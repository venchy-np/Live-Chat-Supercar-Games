import Phaser from 'phaser';
import {
  ActiveRacer,
  CAR_LIVERIES,
  CarLiveryId,
  RaceEvent,
  RacePhase,
  RaceSnapshot,
  TrackObject,
} from '../../shared/types';
import { registerRaceTextures } from './textures';
import { raceAudio } from './audio';

export const WORLD_WIDTH = 540;
export const WORLD_HEIGHT = 960;
const ROAD_LEFT = 46;
const ROAD_RIGHT = WORLD_WIDTH - 46;
const ROAD_WIDTH = ROAD_RIGHT - ROAD_LEFT; // 448px crisp racing tarmac
const START_Y = 0; // world Y moves NEGATIVE as cars drive UP
const PX_PER_METER = 26;

interface CarEntity {
  id: string;
  container: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Image;
  sprite: Phaser.GameObjects.Image;
  flame: Phaser.GameObjects.Ellipse;
  namePlate: Phaser.GameObjects.Graphics;
  nameText: Phaser.GameObjects.Text;
  rankBadge: Phaser.GameObjects.Container;
  rankBg: Phaser.GameObjects.Arc;
  rankText: Phaser.GameObjects.Text;
  displayX: number;
  displayY: number;
  displayPos: number;
  lane: number;
  livery: CarLiveryId;
  targetPos: number;
  prevPos: number;
  wobbleTime: number;
  boostFlash: number;
  overtakePulse: number;
  exhaustTimer: number;
}

interface PropEntity {
  id: string;
  sprite: Phaser.GameObjects.Image;
  lane: number;
  position: number;
  type: 'boost' | 'obstacle';
  triggered: boolean;
}

const LIVERY_HEX_MAP = new Map<CarLiveryId, number>(
  CAR_LIVERIES.map((l) => [l.id, Phaser.Display.Color.HexStringToColor(l.primary).color])
);

export class RaceScene extends Phaser.Scene {
  private snapshot: RaceSnapshot | null = null;
  private cars = new Map<string, CarEntity>();
  private props = new Map<string, PropEntity>();
  private trackGraphics!: Phaser.GameObjects.Graphics;
  private trackLayer!: Phaser.GameObjects.Container;
  private propLayer!: Phaser.GameObjects.Container;
  private carLayer!: Phaser.GameObjects.Container;
  private fxLayer!: Phaser.GameObjects.Container;
  private progressBarGraphics!: Phaser.GameObjects.Graphics;
  private startLights: Phaser.GameObjects.Arc[] = [];
  private confettiEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparkEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smokeEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private cameraTargetY = -280;
  private currentTrackLength = 100;
  private currentLaneCount = 6;
  private lastPhase: RacePhase = 'waiting';
  private shakeTrauma = 0;
  private worldTime = 0;
  private winnerSpotlight!: Phaser.GameObjects.Graphics;
  private celebratingWinnerId: string | null = null;
  private confettiFiredForRound = -1;
  private distanceLabels: Phaser.GameObjects.Text[] = [];
  private turfLeft!: Phaser.GameObjects.TileSprite;
  private turfRight!: Phaser.GameObjects.TileSprite;
  private roadSurface!: Phaser.GameObjects.TileSprite;

  constructor() {
    super({ key: 'RaceScene' });
  }

  create(): void {
    registerRaceTextures(this);

    // Base background fills
    this.cameras.main.setBackgroundColor('#1E5438');

    this.turfLeft = this.add.tileSprite(0, 0, ROAD_LEFT, WORLD_HEIGHT, 'turf_tile').setOrigin(0, 0).setScrollFactor(0);
    this.turfRight = this.add.tileSprite(ROAD_RIGHT, 0, WORLD_WIDTH - ROAD_RIGHT, WORLD_HEIGHT, 'turf_tile').setOrigin(0, 0).setScrollFactor(0);
    this.roadSurface = this.add.tileSprite(ROAD_LEFT, 0, ROAD_WIDTH, WORLD_HEIGHT, 'asphalt_tile').setOrigin(0, 0).setScrollFactor(0);

    this.trackLayer = this.add.container(0, 0);
    this.trackGraphics = this.add.graphics();
    this.trackLayer.add(this.trackGraphics);

    this.propLayer = this.add.container(0, 0);
    this.carLayer = this.add.container(0, 0);
    this.fxLayer = this.add.container(0, 0);

    this.winnerSpotlight = this.add.graphics();
    this.winnerSpotlight.setDepth(50);

    // Pooled particle emitters (zero GC inside update loop)
    this.smokeEmitter = this.add.particles(0, 0, 'fx_circle', {
      lifespan: 420,
      scale: { start: 0.55, end: 1.5 },
      alpha: { start: 0.35, end: 0 },
      tint: [0xdbeafe, 0x94a3b8],
      speedY: { min: 40, max: 110 },
      speedX: { min: -16, max: 16 },
      emitting: false,
      maxParticles: 160,
    });
    this.smokeEmitter.setDepth(15);

    this.sparkEmitter = this.add.particles(0, 0, 'fx_circle', {
      lifespan: 340,
      scale: { start: 0.75, end: 0.1 },
      alpha: { start: 1, end: 0 },
      speed: { min: 90, max: 240 },
      gravityY: 160,
      emitting: false,
      maxParticles: 180,
    });
    this.sparkEmitter.setDepth(35);

    this.confettiEmitter = this.add.particles(0, 0, 'fx_confetti', {
      lifespan: 2400,
      speed: { min: 140, max: 420 },
      angle: { min: 215, max: 325 },
      gravityY: 360,
      rotate: { min: 0, max: 360 },
      scale: { start: 1.1, end: 0.6 },
      alpha: { start: 1, end: 0 },
      tint: [0xfef08a, 0xef4444, 0x38bdf8, 0x10b981, 0xf8fafc, 0xf97316],
      emitting: false,
      maxParticles: 240,
    });
    this.confettiEmitter.setDepth(60);

    // Fixed camera-pinned right-edge progress rail
    this.progressBarGraphics = this.add.graphics();
    this.progressBarGraphics.setScrollFactor(0);
    this.progressBarGraphics.setDepth(80);

    this.buildTrackGeometry(this.currentTrackLength, this.currentLaneCount);
    this.cameras.main.centerOn(WORLD_WIDTH / 2, -260);

    if (this.snapshot) {
      this.applySnapshot(this.snapshot);
    }
  }

  private laneCenterX(lane: number, laneCount: number): number {
    const safeCount = Math.max(1, laneCount);
    const laneW = ROAD_WIDTH / safeCount;
    return ROAD_LEFT + laneW * lane + laneW / 2;
  }

  private meterToWorldY(meters: number): number {
    return START_Y - meters * PX_PER_METER;
  }

  private buildTrackGeometry(trackLength: number, laneCount: number): void {
    this.currentTrackLength = trackLength;
    this.currentLaneCount = Math.max(1, laneCount);

    const g = this.trackGraphics;
    g.clear();

    // Clean old distance markers
    for (const label of this.distanceLabels) {
      label.destroy();
    }
    this.distanceLabels = [];
    this.startLights.forEach((l) => l.destroy());
    this.startLights = [];

    const finishY = this.meterToWorldY(trackLength);
    const topExtY = finishY - 900;
    const bottomExtY = 560;
    const totalH = bottomExtY - topExtY;

    // Trackside grandstand bays & light masts along turf borders
    for (let y = bottomExtY - 80; y >= topExtY; y -= 220) {
      // Left grandstand/foliage accent
      g.fillStyle(0x163f2a, 0.9);
      g.fillRoundedRect(6, y, 24, 140, 4);
      g.fillStyle(0x2d4a3e, 0.85);
      g.fillRect(8, y + 6, 4, 128);
      g.fillStyle(0x94a3b8, 0.65);
      g.fillCircle(24, y + 70, 5);

      // Right grandstand/foliage accent
      g.fillStyle(0x163f2a, 0.9);
      g.fillRoundedRect(WORLD_WIDTH - 30, y - 40, 24, 140, 4);
      g.fillStyle(0x2d4a3e, 0.85);
      g.fillRect(WORLD_WIDTH - 12, y - 34, 4, 128);
      g.fillStyle(0x94a3b8, 0.65);
      g.fillCircle(WORLD_WIDTH - 24, y + 30, 5);
    }

    // Subtle rubber racing grooves inside each lane
    const laneW = ROAD_WIDTH / this.currentLaneCount;
    for (let i = 0; i < this.currentLaneCount; i++) {
      const lx = ROAD_LEFT + i * laneW;
      g.fillStyle(0x000000, i % 2 === 0 ? 0.1 : 0.04);
      g.fillRect(lx, topExtY, laneW, totalH);

      // Wheel track darker strips
      g.fillStyle(0x000000, 0.12);
      g.fillRect(lx + laneW * 0.22, topExtY, Math.max(4, laneW * 0.14), totalH);
      g.fillRect(lx + laneW * 0.64, topExtY, Math.max(4, laneW * 0.14), totalH);
    }

    // Red-and-alabaster FIA rumble curbs on both edges
    const curbW = 11;
    const curbSeg = 28;
    let isRed = true;
    for (let y = topExtY; y < bottomExtY; y += curbSeg) {
      g.fillStyle(isRed ? 0xdc2626 : 0xf8fafc, 1);
      g.fillRect(ROAD_LEFT - curbW, y, curbW, curbSeg);
      g.fillRect(ROAD_RIGHT, y, curbW, curbSeg);
      isRed = !isRed;
    }

    // Crisp outer white track boundary lines
    g.fillStyle(0xf8fafc, 0.9);
    g.fillRect(ROAD_LEFT, topExtY, 3, totalH);
    g.fillRect(ROAD_RIGHT - 3, topExtY, 3, totalH);

    // Individual dashed lane dividers
    g.lineStyle(2, 0xe2e8f0, 0.38);
    for (let i = 1; i < this.currentLaneCount; i++) {
      const divX = ROAD_LEFT + i * laneW;
      for (let y = finishY; y < START_Y + 240; y += 52) {
        g.beginPath();
        g.moveTo(divX, y);
        g.lineTo(divX, y + 26);
        g.strokePath();
      }
    }

    // Distance markers painted directly onto the asphalt every 25% / 20m
    const step = trackLength <= 60 ? 10 : 25;
    for (let m = step; m < trackLength; m += step) {
      const my = this.meterToWorldY(m);
      g.fillStyle(0xf8fafc, 0.2);
      g.fillRect(ROAD_LEFT + 6, my, ROAD_WIDTH - 12, 3);

      const label = this.add
        .text(ROAD_LEFT + 14, my - 22, `${m}M`, {
          fontFamily: 'Barlow Condensed, sans-serif',
          fontSize: '20px',
          fontStyle: '700',
          color: 'rgba(248, 250, 252, 0.38)',
        })
        .setOrigin(0, 0.5);
      this.trackLayer.add(label);
      this.distanceLabels.push(label);

      const labelR = this.add
        .text(ROAD_RIGHT - 14, my - 22, `${trackLength - m}M TO GO`, {
          fontFamily: 'Barlow Condensed, sans-serif',
          fontSize: '15px',
          fontStyle: '700',
          color: 'rgba(248, 250, 252, 0.28)',
        })
        .setOrigin(1, 0.5);
      this.trackLayer.add(labelR);
      this.distanceLabels.push(labelR);
    }

    // Starting line boxes + painted START banner
    g.fillStyle(0xf8fafc, 0.88);
    g.fillRect(ROAD_LEFT, START_Y - 3, ROAD_WIDTH, 6);
    for (let i = 0; i < this.currentLaneCount; i++) {
      const cx = this.laneCenterX(i, this.currentLaneCount);
      const boxW = Math.min(48, laneW * 0.72);
      g.lineStyle(2.5, 0xf8fafc, 0.75);
      g.strokeRect(cx - boxW / 2, START_Y + 8, boxW, 20);
    }
    const startLabel = this.add
      .text(WORLD_WIDTH / 2, START_Y + 128, 'STARTING GRID', {
        fontFamily: 'Barlow Condensed, sans-serif',
        fontSize: '26px',
        fontStyle: '800',
        color: 'rgba(248,250,252,0.22)',
        letterSpacing: 6,
      })
      .setOrigin(0.5);
    this.trackLayer.add(startLabel);
    this.distanceLabels.push(startLabel);

    // Overhead starting signal light bar (5 F1-style race lights) with structural gantry truss
    g.fillStyle(0x000000, 0.34);
    g.fillRect(ROAD_LEFT - 10, START_Y - 76, ROAD_WIDTH + 20, 14); // gantry shadow

    // Truss crossbar spanning track
    g.fillStyle(0x1e293b, 0.96);
    g.fillRect(ROAD_LEFT - 14, START_Y - 110, ROAD_WIDTH + 28, 10);
    g.fillStyle(0x334155, 1);
    g.fillRect(ROAD_LEFT - 14, START_Y - 110, ROAD_WIDTH + 28, 2);
    // Side gantry towers
    g.fillStyle(0x0f172a, 1);
    g.fillRoundedRect(ROAD_LEFT - 20, START_Y - 120, 14, 30, 3);
    g.fillRoundedRect(ROAD_RIGHT + 6, START_Y - 120, 14, 30, 3);
    g.fillStyle(0xef4444, 1);
    g.fillRect(ROAD_LEFT - 18, START_Y - 118, 10, 6);
    g.fillRect(ROAD_RIGHT + 8, START_Y - 118, 10, 6);

    // Signal housing pod
    g.fillStyle(0x0f172a, 0.98);
    g.fillRoundedRect(WORLD_WIDTH / 2 - 96, START_Y - 122, 192, 34, 6);
    g.lineStyle(2, 0x475569, 1);
    g.strokeRoundedRect(WORLD_WIDTH / 2 - 96, START_Y - 122, 192, 34, 6);

    for (let i = 0; i < 5; i++) {
      const lx = WORLD_WIDTH / 2 - 64 + i * 32;
      const bulb = this.add.circle(lx, START_Y - 105, 8.5, 0x1e293b, 1);
      bulb.setStrokeStyle(1.5, 0x475569, 1);
      bulb.setDepth(42);
      this.startLights.push(bulb);
    }

    // Checkered Finish Line + Overhead Gantry Banner
    const sq = 16;
    const cols = Math.ceil(ROAD_WIDTH / sq);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < cols; col++) {
        const x = ROAD_LEFT + col * sq;
        const w = Math.min(sq, ROAD_RIGHT - x);
        const white = (row + col) % 2 === 0;
        g.fillStyle(white ? 0xf8fafc : 0x0f172a, 1);
        g.fillRect(x, finishY - 24 + row * sq, w, sq);
      }
    }

    // Finish overhead arch shadow + truss
    g.fillStyle(0x000000, 0.32);
    g.fillRect(ROAD_LEFT - 10, finishY + 34, ROAD_WIDTH + 20, 14);
    g.fillStyle(0x111827, 0.95);
    g.fillRoundedRect(ROAD_LEFT - 10, finishY - 56, ROAD_WIDTH + 20, 26, 4);
    g.fillStyle(0xef4444, 1);
    g.fillRect(ROAD_LEFT - 10, finishY - 56, 36, 26);
    g.fillRect(ROAD_RIGHT - 26, finishY - 56, 36, 26);

    const finishText = this.add
      .text(WORLD_WIDTH / 2, finishY - 43, 'CHECKERED FINISH', {
        fontFamily: 'Barlow Condensed, sans-serif',
        fontSize: '18px',
        fontStyle: '800',
        color: '#F8FAFC',
        letterSpacing: 4,
      })
      .setOrigin(0.5);
    finishText.setDepth(45);
    this.trackLayer.add(finishText);
    this.distanceLabels.push(finishText);
  }

  private getCarScale(laneCount: number): number {
    if (laneCount <= 4) return 0.62;
    if (laneCount <= 6) return 0.52;
    if (laneCount <= 8) return 0.44;
    if (laneCount <= 10) return 0.38;
    return 0.33;
  }

  private createCarEntity(racer: ActiveRacer, laneCount: number): CarEntity {
    const x = this.laneCenterX(racer.lane, laneCount);
    const y = this.meterToWorldY(racer.position) + 46;
    const scale = this.getCarScale(laneCount);

    const container = this.add.container(x, y);
    container.setDepth(20);

    // Contact shadow
    const shadow = this.add.image(5, 7, 'fx_shadow').setScale(scale * 0.95).setAlpha(0.65);

    // Dynamic exhaust / nitro flame plume
    const flame = this.add.ellipse(0, 82 * scale, 18 * scale, 34 * scale, 0xf97316, 0);
    flame.setBlendMode(Phaser.BlendModes.ADD);

    // Supercar body sprite
    const sprite = this.add.image(0, 0, `car_${racer.livery}`).setScale(scale);

    // Diegetic compact nameplate underneath car
    const plateW = Math.max(44, Math.min(72, (ROAD_WIDTH / Math.max(1, laneCount)) - 10));
    const namePlate = this.add.graphics();
    namePlate.fillStyle(0x0b0f17, 0.9);
    namePlate.fillRoundedRect(-plateW / 2, 52 * scale + 10, plateW, 17, 4);
    namePlate.lineStyle(1.25, LIVERY_HEX_MAP.get(racer.livery) ?? 0xffffff, 0.85);
    namePlate.strokeRoundedRect(-plateW / 2, 52 * scale + 10, plateW, 17, 4);

    const shortName = racer.name.length > 8 ? `${racer.name.slice(0, 7)}…` : racer.name;
    const nameText = this.add
      .text(0, 52 * scale + 18.5, shortName, {
        fontFamily: 'Plus Jakarta Sans, sans-serif',
        fontSize: laneCount >= 10 ? '8.5px' : '9.5px',
        fontStyle: '700',
        color: '#F8FAFC',
      })
      .setOrigin(0.5);

    // Rank badge above nose
    const rankBadge = this.add.container(0, -56 * scale - 13);
    const rankBg = this.add.circle(0, 0, 10, racer.rank === 1 ? 0xf59e0b : 0x111827, 0.94);
    rankBg.setStrokeStyle(1.5, racer.rank === 1 ? 0xfef08a : 0x64748b, 1);
    const rankText = this.add
      .text(0, 0.5, `${racer.rank}`, {
        fontFamily: 'Barlow Condensed, sans-serif',
        fontSize: '12px',
        fontStyle: '800',
        color: racer.rank === 1 ? '#0F172A' : '#F8FAFC',
      })
      .setOrigin(0.5);
    rankBadge.add([rankBg, rankText]);

    container.add([shadow, flame, sprite, namePlate, nameText, rankBadge]);
    this.carLayer.add(container);

    return {
      id: racer.id,
      container,
      shadow,
      sprite,
      flame,
      namePlate,
      nameText,
      rankBadge,
      rankBg,
      rankText,
      displayX: x,
      displayY: y,
      displayPos: racer.position,
      lane: racer.lane,
      livery: racer.livery,
      targetPos: racer.position,
      prevPos: racer.position,
      wobbleTime: 0,
      boostFlash: 0,
      overtakePulse: 0,
      exhaustTimer: Math.random() * 0.2,
    };
  }

  private syncProps(trackObjects: TrackObject[], laneCount: number): void {
    const activeIds = new Set<string>();
    const propScale = Math.max(0.55, Math.min(0.85, (ROAD_WIDTH / Math.max(1, laneCount)) / 68));

    for (const obj of trackObjects) {
      if (obj.lane >= laneCount) continue;
      activeIds.add(obj.id);
      const x = this.laneCenterX(obj.lane, laneCount);
      const y = this.meterToWorldY(obj.position) + 46;
      const texKey =
        obj.type === 'boost'
          ? 'prop_boost'
          : obj.kind === 'oil'
            ? 'prop_oil'
            : obj.kind === 'barrier'
              ? 'prop_barrier'
              : 'prop_cone';

      let entity = this.props.get(obj.id);
      if (!entity) {
        const sprite = this.add.image(x, y, texKey).setScale(propScale).setDepth(8);
        this.propLayer.add(sprite);
        entity = {
          id: obj.id,
          sprite,
          lane: obj.lane,
          position: obj.position,
          type: obj.type,
          triggered: obj.triggeredBy.length > 0,
        };
        this.props.set(obj.id, entity);
      } else {
        entity.sprite.setPosition(x, y).setScale(propScale);
        entity.triggered = obj.triggeredBy.length > 0;
        entity.sprite.setAlpha(entity.triggered ? 0.35 : 1);
      }
    }

    for (const [id, entity] of this.props.entries()) {
      if (!activeIds.has(id)) {
        entity.sprite.destroy();
        this.props.delete(id);
      }
    }
  }

  private updateStartLights(phase: RacePhase, countdownMs: number): void {
    const total = this.startLights.length;
    if (total === 0) return;

    if (phase === 'waiting') {
      this.startLights.forEach((b) => b.setFillStyle(0x1e293b, 1));
    } else if (phase === 'countdown') {
      const secsLeft = Math.ceil(countdownMs / 1000);
      const litCount = Math.min(total, Math.max(1, total - secsLeft + 2));
      this.startLights.forEach((b, idx) => {
        b.setFillStyle(idx < litCount ? 0xef4444 : 0x1e293b, 1);
      });
    } else if (phase === 'racing') {
      this.startLights.forEach((b) => b.setFillStyle(0x10b981, 1));
    } else {
      this.startLights.forEach((b) => b.setFillStyle(0xf59e0b, 1));
    }
  }

  private spawnFloatingText(x: number, y: number, text: string, color: string, size = 16): void {
    const label = this.add
      .text(x, y, text, {
        fontFamily: 'Barlow Condensed, sans-serif',
        fontSize: `${size}px`,
        fontStyle: '800',
        color,
        stroke: '#0F172A',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(55);
    this.fxLayer.add(label);

    this.tweens.add({
      targets: label,
      y: y - 48,
      alpha: 0,
      scaleX: 1.08,
      scaleY: 1.08,
      duration: 920,
      ease: 'Cubic.easeOut',
      onComplete: () => label.destroy(),
    });
  }

  public applySnapshot(snapshot: RaceSnapshot): void {
    this.snapshot = snapshot;
    if (!this.scene || !this.scene.isActive('RaceScene')) return;

    const laneCount = Math.max(1, snapshot.racers.length);
    if (
      snapshot.config.trackLength !== this.currentTrackLength ||
      laneCount !== this.currentLaneCount
    ) {
      this.buildTrackGeometry(snapshot.config.trackLength, laneCount);
      // Rebuild cars if lane sizing shifted dramatically
      for (const entity of this.cars.values()) {
        entity.container.destroy();
      }
      this.cars.clear();
    }

    this.syncProps(snapshot.trackObjects, laneCount);
    this.updateStartLights(snapshot.phase, snapshot.countdownRemainingMs);

    const activeIds = new Set<string>();
    for (const racer of snapshot.racers) {
      activeIds.add(racer.id);
      let entity = this.cars.get(racer.id);
      if (!entity) {
        entity = this.createCarEntity(racer, laneCount);
        this.cars.set(racer.id, entity);
      } else {
        entity.lane = racer.lane;
        entity.targetPos = racer.position;
        if (entity.livery !== racer.livery) {
          entity.livery = racer.livery;
          entity.sprite.setTexture(`car_${racer.livery}`);
        }
        entity.rankText.setText(`${racer.rank}`);
        entity.rankBg.setFillStyle(racer.rank === 1 ? 0xf59e0b : racer.rank === 2 ? 0xe2e8f0 : racer.rank === 3 ? 0xd97706 : 0x111827, 0.96);
        entity.rankBg.setStrokeStyle(1.5, racer.rank === 1 ? 0xfef08a : 0x64748b, 1);
        entity.rankText.setColor(racer.rank <= 2 ? '#0F172A' : '#F8FAFC');

        // Visual dimming if marked inactive/eliminated (still eligible next round)
        entity.container.setAlpha(racer.eliminated ? 0.58 : 1);
      }
    }

    for (const [id, entity] of this.cars.entries()) {
      if (!activeIds.has(id)) {
        entity.container.destroy();
        this.cars.delete(id);
      }
    }

    // Detect phase transitions
    if (snapshot.phase !== this.lastPhase) {
      if (snapshot.phase === 'waiting' || snapshot.phase === 'countdown') {
        this.celebratingWinnerId = null;
        this.winnerSpotlight.clear();
        for (const entity of this.cars.values()) {
          entity.displayPos = 0;
          entity.targetPos = 0;
          entity.displayY = this.meterToWorldY(0) + 46;
          entity.wobbleTime = 0;
          entity.boostFlash = 0;
        }
        const startCamY = this.meterToWorldY(8.5);
        this.cameraTargetY = startCamY;
        this.cameras.main.centerOn(WORLD_WIDTH / 2, startCamY);
        this.turfLeft.tilePositionY = this.cameras.main.scrollY;
        this.turfRight.tilePositionY = this.cameras.main.scrollY;
        this.roadSurface.tilePositionY = this.cameras.main.scrollY;
      } else if (snapshot.phase === 'finished' && this.confettiFiredForRound !== snapshot.roundNumber) {
        this.confettiFiredForRound = snapshot.roundNumber;
        const winner = snapshot.lastResults[0];
        if (winner) {
          this.celebratingWinnerId = winner.playerId;
          const entity = this.cars.get(winner.playerId);
          if (entity) {
            this.confettiEmitter.explode(140, entity.displayX, entity.displayY - 40);
          } else {
            this.confettiEmitter.explode(140, WORLD_WIDTH / 2, this.meterToWorldY(snapshot.config.trackLength));
          }
        }
        this.shakeTrauma = 0.45;
      }
      this.lastPhase = snapshot.phase;
    }
  }

  public handleEvent(event: RaceEvent): void {
    if (!this.scene || !this.scene.isActive('RaceScene')) return;

    switch (event.type) {
      case 'race:countdown_tick': {
        raceAudio.playCountdownBeep(event.secondsLeft);
        this.shakeTrauma = Math.max(this.shakeTrauma, 0.12);
        break;
      }
      case 'race:started': {
        raceAudio.playRaceStart();
        this.shakeTrauma = Math.max(this.shakeTrauma, 0.25);
        for (const entity of this.cars.values()) {
          this.smokeEmitter.explode(5, entity.displayX, entity.displayY + 42);
        }
        break;
      }
      case 'player:moved': {
        const entity = this.cars.get(event.playerId);
        if (entity) {
          raceAudio.playMove(event.boosted);
          if (event.boosted) {
            entity.boostFlash = 0.9;
            this.sparkEmitter.setParticleTint([0x38bdf8, 0xfde047, 0xf97316]);
            this.sparkEmitter.explode(18, entity.displayX, entity.displayY + 34);
            this.spawnFloatingText(
              entity.displayX,
              entity.displayY - 44,
              `TURBO +${event.delta.toFixed(1)}m`,
              '#38BDF8',
              18
            );
            this.shakeTrauma = Math.max(this.shakeTrauma, 0.22);
          } else {
            this.spawnFloatingText(
              entity.displayX,
              entity.displayY - 38,
              `+${event.delta.toFixed(1)}m`,
              '#F8FAFC',
              14
            );
          }
        }
        break;
      }
      case 'player:obstacle': {
        const entity = this.cars.get(event.playerId);
        if (entity) {
          raceAudio.playObstacle();
          entity.wobbleTime = 0.85;
          this.sparkEmitter.setParticleTint([0xef4444, 0xf97316, 0xfef08a]);
          this.sparkEmitter.explode(14, entity.displayX, entity.displayY);
          this.spawnFloatingText(
            entity.displayX,
            entity.displayY - 46,
            `HIT -${event.penalty.toFixed(1)}m`,
            '#F87171',
            16
          );
          this.shakeTrauma = Math.max(this.shakeTrauma, 0.34);
        }
        break;
      }
      case 'player:overtake': {
        const entity = this.cars.get(event.playerId);
        if (entity) {
          raceAudio.playOvertake();
          entity.overtakePulse = 0.9;
          this.spawnFloatingText(
            entity.displayX,
            entity.displayY - 64,
            `OVERTAKE P${event.newRank}!`,
            '#FDE047',
            17
          );
        }
        break;
      }
      case 'race:finished': {
        raceAudio.playFinishFanfare();
        if (event.winner) {
          this.celebratingWinnerId = event.winner.playerId;
          const entity = this.cars.get(event.winner.playerId);
          if (entity) {
            this.confettiEmitter.explode(120, entity.displayX, entity.displayY - 24);
          }
        }
        break;
      }
      case 'race:reset': {
        this.celebratingWinnerId = null;
        this.winnerSpotlight.clear();
        break;
      }
    }
  }

  private drawProgressRail(snapshot: RaceSnapshot): void {
    const g = this.progressBarGraphics;
    g.clear();

    const railX = WORLD_WIDTH - 14;
    const railTop = 82;
    const railBottom = WORLD_HEIGHT - 82;
    const railH = railBottom - railTop;

    // Subtle track rail spine
    g.fillStyle(0x0b0f17, 0.65);
    g.fillRoundedRect(railX - 4, railTop - 4, 8, railH + 8, 4);
    g.fillStyle(0xf8fafc, 0.25);
    g.fillRect(railX - 1, railTop, 2, railH);

    // Checkered mini-flag dot at top of rail
    g.fillStyle(0xef4444, 0.95);
    g.fillCircle(railX, railTop, 4);

    // Racer dots along the rail
    for (const racer of snapshot.racers) {
      const ratio = Math.min(1, Math.max(0, racer.position / Math.max(1, snapshot.config.trackLength)));
      const ry = railBottom - ratio * railH;
      const color = LIVERY_HEX_MAP.get(racer.livery) ?? 0xffffff;
      g.fillStyle(0x000000, 0.6);
      g.fillCircle(railX, ry, racer.rank === 1 ? 6.5 : 5);
      g.fillStyle(color, 1);
      g.fillCircle(railX, ry, racer.rank === 1 ? 5 : 3.5);
    }
  }

  update(_time: number, rawDeltaMs: number): void {
    const dt = Math.min(0.05, Math.max(0.001, rawDeltaMs / 1000));
    if (!this.snapshot) return;

    if (this.snapshot.phase === 'paused') {
      this.drawProgressRail(this.snapshot);
      return;
    }

    this.worldTime += dt;

    const laneCount = Math.max(1, this.snapshot.racers.length);
    const scale = this.getCarScale(laneCount);

    let maxPos = 0;
    let avgPos = 0;

    for (const entity of this.cars.values()) {
      const targetX = this.laneCenterX(entity.lane, laneCount);
      entity.displayX = Phaser.Math.Linear(entity.displayX, targetX, Math.min(1, dt * 10));

      const lerpSpeed = entity.boostFlash > 0 ? 9.5 : 6.2;
      entity.displayPos = Phaser.Math.Linear(entity.displayPos, entity.targetPos, Math.min(1, dt * lerpSpeed));
      const speed = Math.abs(entity.targetPos - entity.displayPos);
      entity.displayY = this.meterToWorldY(entity.displayPos) + 46;

      // Subtle engine idle vibration when on grid or racing
      const idleJitter =
        this.snapshot.phase === 'countdown'
          ? Math.sin(this.worldTime * 48 + entity.lane * 1.7) * 1.8
          : this.snapshot.phase === 'waiting'
            ? Math.sin(this.worldTime * 14 + entity.lane) * 0.6
            : 0;

      // Wobble tilt on obstacle hit
      let wobbleRot = 0;
      if (entity.wobbleTime > 0) {
        entity.wobbleTime = Math.max(0, entity.wobbleTime - dt);
        wobbleRot = Math.sin(this.worldTime * 40) * 0.24 * entity.wobbleTime;
      }

      // Squash-and-stretch on turbo surge
      let sx = scale;
      let sy = scale;
      if (entity.boostFlash > 0) {
        entity.boostFlash = Math.max(0, entity.boostFlash - dt);
        sx = scale * 0.94;
        sy = scale * (1 + 0.14 * entity.boostFlash);
      }

      // Overtake rank pulse
      if (entity.overtakePulse > 0) {
        entity.overtakePulse = Math.max(0, entity.overtakePulse - dt);
        const pulse = 1 + Math.sin(entity.overtakePulse * Math.PI) * 0.45;
        entity.rankBadge.setScale(pulse);
      } else {
        entity.rankBadge.setScale(1);
      }

      entity.container.setPosition(entity.displayX + idleJitter * 0.35, entity.displayY + idleJitter);
      entity.sprite.setScale(sx, sy).setRotation(wobbleRot);
      entity.shadow.setScale(sx * 0.95, sy * 0.95).setRotation(wobbleRot);

      // Exhaust flame plume
      const flameAlpha =
        entity.boostFlash > 0
          ? 0.95
          : speed > 0.35
            ? Math.min(0.75, speed * 0.2)
            : 0;
      entity.flame.setAlpha(flameAlpha);
      if (flameAlpha > 0) {
        const flicker = 0.8 + Math.sin(this.worldTime * 55 + entity.lane) * 0.28;
        entity.flame.setFillStyle(entity.boostFlash > 0 ? 0x38bdf8 : 0xf97316, flameAlpha);
        entity.flame.setScale(1, flicker * (entity.boostFlash > 0 ? 1.85 : 1));
      }

      // Subtle exhaust smoke during countdown or boost
      entity.exhaustTimer -= dt;
      if (entity.exhaustTimer <= 0 && (this.snapshot.phase === 'countdown' || speed > 1.2)) {
        entity.exhaustTimer = entity.boostFlash > 0 ? 0.04 : 0.12;
        this.smokeEmitter.emitParticleAt(entity.displayX, entity.displayY + 56 * scale);
      }

      maxPos = Math.max(maxPos, entity.displayPos);
      avgPos += entity.displayPos;
    }

    if (this.cars.size > 0) {
      avgPos /= this.cars.size;
    }

    // Winner spotlight beam
    this.winnerSpotlight.clear();
    if (this.snapshot.phase === 'finished' && this.celebratingWinnerId) {
      const winnerEntity = this.cars.get(this.celebratingWinnerId);
      if (winnerEntity) {
        const pulse = 0.18 + Math.sin(this.worldTime * 6) * 0.06;
        this.winnerSpotlight.fillStyle(0xfef08a, pulse);
        this.winnerSpotlight.fillCircle(winnerEntity.displayX, winnerEntity.displayY, 88);
        this.winnerSpotlight.lineStyle(3, 0xfde047, 0.85);
        this.winnerSpotlight.strokeCircle(winnerEntity.displayX, winnerEntity.displayY, 64 + Math.sin(this.worldTime * 8) * 6);
      }
    }

    // Smooth smart camera framing: always show leader clearly with generous lookahead
    const focusMeters =
      this.snapshot.phase === 'waiting' || this.snapshot.phase === 'countdown'
        ? 8.5
        : this.snapshot.phase === 'finished'
          ? Math.max(this.snapshot.config.trackLength - 6, maxPos - 5)
          : Math.max(8.5, maxPos * 0.78 + avgPos * 0.22 + 3.5);

    this.cameraTargetY = this.meterToWorldY(focusMeters);
    const cam = this.cameras.main;
    const nextCamY = Phaser.Math.Linear(cam.midPoint.y, this.cameraTargetY, Math.min(1, dt * 4.5));

    // Decaying trauma^2 camera shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTrauma > 0) {
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.4);
      const power = this.shakeTrauma * this.shakeTrauma * 12;
      shakeX = (Math.random() * 2 - 1) * power;
      shakeY = (Math.random() * 2 - 1) * power;
    }

    cam.centerOn(WORLD_WIDTH / 2 + shakeX, nextCamY + shakeY);

    // Sync viewport-pinned scrolling background tiles (zero oversized WebGL textures)
    this.turfLeft.tilePositionY = cam.scrollY;
    this.turfRight.tilePositionY = cam.scrollY;
    this.roadSurface.tilePositionY = cam.scrollY;

    this.drawProgressRail(this.snapshot);
  }
}
