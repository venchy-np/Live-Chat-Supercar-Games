import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { EncoderState, EncoderStatus } from '../shared/types';
import { logger } from './logger';

interface FFmpegStreamerOptions {
  onStatusChange: (status: EncoderStatus) => void;
}

function detectX11ScreenSize(display: string): string | null {
  const envSize = (process.env.FFMPEG_DISPLAY_SIZE ?? '').trim();
  if (/^\d{3,5}x\d{3,5}$/.test(envSize)) {
    return envSize;
  }
  const cleanDisplay = display.split('.')[0];
  try {
    const out = execFileSync('xdpyinfo', ['-display', cleanDisplay], {
      encoding: 'utf-8',
      timeout: 2500,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = out.match(/dimensions:\s+(\d+x\d+)\s+pixels/i);
    if (m) return m[1];
  } catch {
    // try xrandr fallback
  }
  try {
    const out = execFileSync('xrandr', ['--current'], {
      encoding: 'utf-8',
      timeout: 2500,
      env: { ...process.env, DISPLAY: cleanDisplay },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = out.match(/current\s+(\d+)\s*x\s*(\d+)/i);
    if (m) return `${m[1]}x${m[2]}`;
  } catch {
    // fallback handled below
  }
  return null;
}

function extractLastMeaningfulError(lines: string[], streamKey: string): string | null {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (
      /frame=|fps=|bitrate=|speed=|elapsed=|Press \[q\]|Input #|Output #|Stream #|Metadata:|Duration:/i.test(
        trimmed
      )
    ) {
      continue;
    }
    return trimmed.replaceAll(streamKey, '***').slice(0, 180);
  }
  return null;
}

export class FFmpegStreamer {
  private readonly onStatusChange: (status: EncoderStatus) => void;

  private ffmpegAvailable = false;
  private state: EncoderState = 'stopped';
  private child: ChildProcess | null = null;
  private intendedRunning = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private startedAt: number | null = null;
  private restartCount = 0;
  private framesEncoded = 0;
  private fps = 0;
  private bitrateKbps = 0;
  private lastError: string | null = null;

  constructor(options: FFmpegStreamerOptions) {
    this.onStatusChange = options.onStatusChange;
    this.probeFFmpeg();
  }

  private getStreamKey(): string {
    return (process.env.YOUTUBE_STREAM_KEY ?? '').trim();
  }

  private getRtmpBase(): string {
    return (process.env.YOUTUBE_RTMP_URL ?? 'rtmps://a.rtmps.youtube.com/live2').replace(/\/+$/, '');
  }

  private getVideoSource(): string {
    const mode = (process.env.FFMPEG_VIDEO_SOURCE ?? 'gamewindow').trim();
    if (mode === 'gamewindow') return 'gamewindow';
    if (mode === 'testsrc') return 'testsrc';
    const display = (process.env.FFMPEG_DISPLAY ?? process.env.DISPLAY ?? ':0').trim();
    return `x11grab:${display}`;
  }

  private getTargetBitrate(): string {
    const raw = (process.env.FFMPEG_VIDEO_BITRATE ?? '4500k').trim();
    return /^[0-9]{3,5}k$/.test(raw) ? raw : '4500k';
  }

  private probeFFmpeg(): void {
    try {
      const check = spawn('ffmpeg', ['-version'], { stdio: 'ignore' });
      check.on('error', () => {
        this.ffmpegAvailable = false;
        this.state = 'unavailable';
        this.lastError = 'ffmpeg binary not found on this host (install via: sudo apt install ffmpeg).';
        this.emitStatus();
      });
      check.on('close', (code) => {
        this.ffmpegAvailable = code === 0;
        if (!this.ffmpegAvailable) {
          this.state = 'unavailable';
          this.lastError = 'ffmpeg binary exited unexpectedly during check.';
        } else if (this.state === 'unavailable') {
          this.state = 'stopped';
          this.lastError = null;
        }
        this.emitStatus();
      });
    } catch {
      this.ffmpegAvailable = false;
      this.state = 'unavailable';
      this.lastError = 'ffmpeg binary not available on this host.';
      this.emitStatus();
    }
  }

  getStatus(): EncoderStatus {
    return {
      state: this.state,
      ffmpegAvailable: this.ffmpegAvailable,
      streamKeyConfigured: this.getStreamKey().length > 0,
      videoSource: this.getVideoSource(),
      resolution: '1080x1920',
      fps: this.state === 'streaming' ? this.fps : 30,
      bitrateKbps: this.state === 'streaming' ? this.bitrateKbps : 0,
      framesEncoded: this.framesEncoded,
      uptimeSeconds:
        this.startedAt !== null && (this.state === 'streaming' || this.state === 'starting')
          ? Math.max(0, Math.round((Date.now() - this.startedAt) / 1000))
          : 0,
      restartCount: this.restartCount,
      awaitingFrames: this.isAwaitingFrames(),
      lastError: this.lastError,
    };
  }

  isAwaitingFrames(): boolean {
    return (
      this.getVideoSource() === 'gamewindow' &&
      this.intendedRunning &&
      (this.state === 'starting' || this.state === 'streaming' || this.state === 'reconnecting')
    );
  }

  writeFrame(jpegBuffer: Buffer): boolean {
    if (!this.isAwaitingFrames() || !this.child || !this.child.stdin) {
      return false;
    }
    if (jpegBuffer.length < 4 || jpegBuffer[0] !== 0xff || jpegBuffer[1] !== 0xd8) {
      return false;
    }
    const stdin = this.child.stdin;
    if (stdin.destroyed || !stdin.writable) {
      return false;
    }
    // Avoid unbounded RAM growth if encoding lags behind capture
    if (stdin.writableLength > 4 * 1024 * 1024) {
      return true;
    }
    try {
      stdin.write(jpegBuffer);
      return true;
    } catch {
      return false;
    }
  }

  private emitStatus(): void {
    this.onStatusChange(this.getStatus());
  }

  start(): { ok: boolean; error?: string } {
    if (!this.ffmpegAvailable) {
      this.lastError = 'Install ffmpeg on Linux (sudo apt install ffmpeg) to start streaming.';
      this.state = 'unavailable';
      this.emitStatus();
      return { ok: false, error: this.lastError };
    }

    const streamKey = this.getStreamKey();
    if (!streamKey) {
      this.lastError = 'Set YOUTUBE_STREAM_KEY in Setup / environment variables before streaming.';
      this.state = 'error';
      this.emitStatus();
      return { ok: false, error: this.lastError };
    }

    if (this.getVideoSource() === 'gamewindow' && !(process.env.INTERNAL_FRAME_TOKEN ?? '').trim()) {
      this.lastError =
        'Direct Game Window capture requires the desktop app. Run from the Linux AppImage or set FFMPEG_VIDEO_SOURCE=x11grab / testsrc.';
      this.state = 'error';
      this.emitStatus();
      return { ok: false, error: this.lastError };
    }

    if (this.child) {
      return { ok: true };
    }

    this.restartCount = 0;
    this.framesEncoded = 0;
    this.intendedRunning = true;
    this.launchProcess();
    return { ok: true };
  }

  private launchProcess(): void {
    const streamKey = this.getStreamKey();
    if (!streamKey || !this.intendedRunning) return;

    const rtmpTarget = `${this.getRtmpBase()}/${streamKey}`;
    const bitrate = this.getTargetBitrate();
    const videoSource = this.getVideoSource();

    const isTestSrc = videoSource === 'testsrc';
    const isGameWindow = videoSource === 'gamewindow';
    let inputArgs: string[];
    let videoFilterArgs: string[] = [];

    if (isTestSrc) {
      inputArgs = ['-re', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30'];
    } else if (isGameWindow) {
      // Direct Game Window Capture: Electron pipes rendered 9:16 MJPEG frames straight
      // into stdin. Works identically on Wayland and X11 with zero black screens.
      inputArgs = [
        '-thread_queue_size',
        '64',
        '-f',
        'image2pipe',
        '-use_wallclock_as_timestamps',
        '1',
        '-vcodec',
        'mjpeg',
        '-i',
        'pipe:0',
      ];
      videoFilterArgs = [
        '-vf',
        'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black',
        '-vsync',
        'cfr',
      ];
    } else {
      const display = videoSource.replace(/^x11grab:/, '') || ':0';
      const detectedSize = detectX11ScreenSize(display);
      // Do NOT request 1080x1920 directly on landscape monitors (causes FFmpeg exit code 234!).
      // Instead grab the real display dimensions and cleanly fit into 1080x1920 portrait output.
      inputArgs = [
        '-f',
        'x11grab',
        '-framerate',
        '30',
        ...(detectedSize ? ['-video_size', detectedSize] : []),
        '-i',
        display,
      ];
      videoFilterArgs = [
        '-vf',
        'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black',
      ];
      logger.info('FFmpeg', 'Detected X11 capture dimensions', {
        display,
        detectedSize: detectedSize ?? 'auto',
      });
    }

    const args = [
      '-hide_banner',
      '-loglevel',
      'warning',
      '-stats',
      ...inputArgs,
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      ...videoFilterArgs,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-tune',
      'zerolatency',
      '-r',
      '30',
      '-g',
      '60',
      '-keyint_min',
      '60',
      '-b:v',
      bitrate,
      '-maxrate',
      bitrate,
      '-bufsize',
      '9000k',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '44100',
      '-shortest',
      '-f',
      'flv',
      rtmpTarget,
    ];

    this.state = 'starting';
    this.startedAt = Date.now();
    this.lastError = isGameWindow ? 'Preparing Direct Game Window capture...' : null;
    this.emitStatus();

    const stderrLines: string[] = [];

    logger.info('FFmpeg', 'Spawning 1080x1920@30fps RTMPS encoder', { source: videoSource, bitrate });

    try {
      const child = spawn('ffmpeg', args, {
        stdio: [isGameWindow ? 'pipe' : 'ignore', 'ignore', 'pipe'],
      });
      this.child = child;
      child.stdin?.on('error', () => {
        // Ignore EPIPE when FFmpeg exits cleanly or restarts
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8');
        const safeText = text.replaceAll(streamKey, '***');
        for (const l of safeText.split(/\r?\n/)) {
          const clean = l.trim();
          if (clean) {
            stderrLines.push(clean);
            if (stderrLines.length > 30) stderrLines.shift();
          }
        }
        const frameMatch = safeText.match(/frame=\s*(\d+)/);
        const fpsMatch = safeText.match(/fps=\s*([\d.]+)/);
        const brMatch = safeText.match(/bitrate=\s*([\d.]+)kbits\/s/);
        if (frameMatch) {
          this.framesEncoded = Number(frameMatch[1]);
          if (this.state !== 'streaming') {
            this.state = 'streaming';
            this.lastError = null;
            this.emitStatus();
          }
        }
        if (fpsMatch) this.fps = Math.round(Number(fpsMatch[1]) * 10) / 10;
        if (brMatch) {
          this.bitrateKbps = Math.round(Number(brMatch[1]));
          if (
            !isTestSrc &&
            !isGameWindow &&
            this.framesEncoded >= 180 &&
            this.bitrateKbps > 0 &&
            this.bitrateKbps < 200
          ) {
            this.lastError = `Very low bitrate (${this.bitrateKbps} kbps) — x11grab may be capturing a black screen (common on Wayland). Switch FFmpeg Video Source to Direct Game Window Capture in Setup.`;
          }
        }
      });

      child.on('error', (err) => {
        this.child = null;
        this.state = 'error';
        this.lastError = err.message.replaceAll(streamKey, '***');
        this.emitStatus();
        logger.error('FFmpeg', 'Encoder spawn error', { error: this.lastError });
        this.scheduleRestart();
      });

      child.on('close', (code) => {
        this.child = null;
        if (!this.intendedRunning) {
          this.state = 'stopped';
          this.startedAt = null;
          this.emitStatus();
          logger.info('FFmpeg', 'Encoder stopped cleanly');
          return;
        }
        const detail = extractLastMeaningfulError(stderrLines, streamKey);
        const waylandHint =
          !isTestSrc && !isGameWindow && process.env.XDG_SESSION_TYPE === 'wayland' && !detail?.includes('Wayland')
            ? ' (Wayland session detected — switch FFmpeg Video Source to Direct Game Window Capture)'
            : '';
        this.state = 'reconnecting';
        this.lastError = detail
          ? `FFmpeg error (code ${code ?? 'unknown'}): ${detail}${waylandHint}`
          : `Encoder exited unexpectedly (code ${code ?? 'unknown'}). Reconnecting...${waylandHint}`;
        this.emitStatus();
        logger.warn('FFmpeg', 'Unexpected exit; scheduling recovery', { code, detail });
        this.scheduleRestart();
      });
    } catch (err) {
      this.child = null;
      this.state = 'error';
      this.lastError = (err instanceof Error ? err.message : 'Failed to start ffmpeg').replaceAll(streamKey, '***');
      this.emitStatus();
      this.scheduleRestart();
    }
  }

  private scheduleRestart(): void {
    if (!this.intendedRunning || this.restartTimer) return;
    this.restartCount += 1;
    // Cap auto-restarts at 5 for invalid configuration errors so logs/CPU aren't spammed endlessly
    if (this.restartCount >= 5 && this.framesEncoded === 0) {
      this.intendedRunning = false;
      this.state = 'error';
      this.emitStatus();
      logger.warn('FFmpeg', 'Stopped auto-restart after repeated zero-frame failures');
      return;
    }
    const delay = Math.min(30000, 2500 * 2 ** Math.min(this.restartCount, 3));
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.intendedRunning) {
        this.launchProcess();
      }
    }, delay);
  }

  stop(): void {
    this.intendedRunning = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child) {
      const proc = this.child;
      this.child = null;
      try {
        proc.stdin?.end();
      } catch {
        // ignore
      }
      try {
        proc.kill('SIGTERM');
        setTimeout(() => {
          if (!proc.killed) {
            proc.kill('SIGKILL');
          }
        }, 3000).unref();
      } catch {
        // Already gone
      }
    }
    if (this.ffmpegAvailable) {
      this.state = 'stopped';
    }
    this.startedAt = null;
    this.emitStatus();
  }

  dispose(): void {
    this.stop();
  }
}
