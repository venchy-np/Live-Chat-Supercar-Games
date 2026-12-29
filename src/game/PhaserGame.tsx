import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import { RaceEvent, RaceSnapshot } from '../../shared/types';
import { RaceScene, WORLD_HEIGHT, WORLD_WIDTH } from './RaceScene';

interface PhaserGameProps {
  snapshot: RaceSnapshot | null;
  latestEvent: RaceEvent | null;
}

export function PhaserGame({ snapshot, latestEvent }: PhaserGameProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<Phaser.Game | null>(null);
  const sceneRef = useRef<RaceScene | null>(null);
  const latestSnapshotRef = useRef<RaceSnapshot | null>(snapshot);

  latestSnapshotRef.current = snapshot;

  // Mount Phaser 3 exactly once
  useEffect(() => {
    const container = containerRef.current;
    if (!container || gameRef.current) return;

    const scene = new RaceScene();
    sceneRef.current = scene;

    const forceCanvas =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('renderer') === 'canvas';

    const config: Phaser.Types.Core.GameConfig = {
      type: forceCanvas ? Phaser.CANVAS : Phaser.AUTO,
      parent: container,
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      backgroundColor: '#1E5438',
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
      },
      render: {
        antialias: true,
        pixelArt: false,
        powerPreference: 'high-performance',
      },
      fps: {
        target: 60,
        forceSetTimeOut: false,
      },
      audio: {
        noAudio: true,
      },
      scene: [scene],
    };

    const game = new Phaser.Game(config);
    gameRef.current = game;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
    };
    game.canvas?.addEventListener('webglcontextlost', handleContextLost);

    // Push initial buffered snapshot once scene is ready
    const readyCheck = window.setInterval(() => {
      if (scene.scene && scene.scene.isActive('RaceScene')) {
        if (latestSnapshotRef.current) {
          scene.applySnapshot(latestSnapshotRef.current);
        }
        window.clearInterval(readyCheck);
      }
    }, 60);

    return () => {
      window.clearInterval(readyCheck);
      game.canvas?.removeEventListener('webglcontextlost', handleContextLost);
      sceneRef.current = null;
      game.destroy(true);
      gameRef.current = null;
    };
  }, []);

  // Stream snapshots into Phaser scene via ref (zero React canvas teardown)
  useEffect(() => {
    if (snapshot && sceneRef.current) {
      sceneRef.current.applySnapshot(snapshot);
    }
  }, [snapshot]);

  // Stream discrete race events (boosts, obstacles, overtakes, victory confetti)
  useEffect(() => {
    if (latestEvent && sceneRef.current) {
      sceneRef.current.handleEvent(latestEvent);
    }
  }, [latestEvent]);

  return (
    <div
      ref={containerRef}
      data-testid="phaser-stage"
      className="h-full w-full overflow-hidden rounded-xl bg-[#0E1116] shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
      style={{ aspectRatio: '9 / 16' }}
    />
  );
}
