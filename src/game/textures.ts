import Phaser from 'phaser';
import { CAR_LIVERIES, CarLivery } from '../../shared/types';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function generateSupercarTexture(scene: Phaser.Scene, livery: CarLivery): void {
  const key = `car_${livery.id}`;
  if (scene.textures.exists(key)) return;

  // High-resolution crisp top-down GT supercar pointing UP (-Y)
  const W = 96;
  const H = 168;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cx = W / 2;

  // Wide slick tires (front + rear)
  const drawTire = (tx: number, ty: number, tw: number, th: number) => {
    ctx.fillStyle = '#0B0F17';
    drawRoundedRect(ctx, tx, ty, tw, th, 4);
    ctx.fill();
    ctx.fillStyle = '#263042';
    ctx.fillRect(tx + 2, ty + 4, tw - 4, 2);
    ctx.fillRect(tx + 2, ty + th - 6, tw - 4, 2);
  };
  drawTire(10, 32, 13, 28);
  drawTire(W - 23, 32, 13, 28);
  drawTire(8, 108, 15, 32);
  drawTire(W - 23, 108, 15, 32);

  // Carbon front aero splitter
  ctx.fillStyle = '#111827';
  ctx.beginPath();
  ctx.moveTo(22, 22);
  ctx.quadraticCurveTo(cx, 8, W - 22, 22);
  ctx.lineTo(W - 18, 34);
  ctx.lineTo(18, 34);
  ctx.closePath();
  ctx.fill();

  // Main sculpted chassis silhouette
  const bodyGrad = ctx.createLinearGradient(16, 0, W - 16, 0);
  bodyGrad.addColorStop(0, livery.secondary);
  bodyGrad.addColorStop(0.28, livery.primary);
  bodyGrad.addColorStop(0.55, livery.primary);
  bodyGrad.addColorStop(1, livery.secondary);

  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(cx, 13);
  ctx.bezierCurveTo(W - 24, 14, W - 15, 28, W - 14, 48);
  ctx.lineTo(W - 18, 72); // sculpted waist
  ctx.bezierCurveTo(W - 12, 92, W - 10, 118, W - 14, 142);
  ctx.quadraticCurveTo(W - 16, 154, W - 26, 156);
  ctx.lineTo(26, 156);
  ctx.quadraticCurveTo(16, 154, 14, 142);
  ctx.bezierCurveTo(10, 118, 12, 92, 18, 72);
  ctx.lineTo(14, 48);
  ctx.bezierCurveTo(15, 28, 24, 14, cx, 13);
  ctx.closePath();
  ctx.fill();

  // Subtle metallic outline
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.stroke();

  // Twin racing stripes down the centerline
  ctx.save();
  ctx.clip();
  ctx.fillStyle = livery.stripe;
  ctx.fillRect(cx - 7, 10, 5, 150);
  ctx.fillRect(cx + 2, 10, 5, 150);

  // Subtle top specular highlight along fenders
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  drawRoundedRect(ctx, 18, 28, 7, 46, 3);
  ctx.fill();
  drawRoundedRect(ctx, W - 25, 28, 7, 46, 3);
  ctx.fill();
  drawRoundedRect(ctx, 15, 96, 8, 42, 4);
  ctx.fill();
  drawRoundedRect(ctx, W - 23, 96, 8, 42, 4);
  ctx.fill();

  // Hood aero vents
  ctx.fillStyle = 'rgba(10, 15, 25, 0.72)';
  ctx.beginPath();
  ctx.moveTo(28, 36);
  ctx.lineTo(39, 32);
  ctx.lineTo(37, 47);
  ctx.lineTo(27, 47);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(W - 28, 36);
  ctx.lineTo(W - 39, 32);
  ctx.lineTo(W - 37, 47);
  ctx.lineTo(W - 27, 47);
  ctx.closePath();
  ctx.fill();

  // Side cooling intake scoops
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.moveTo(15, 74);
  ctx.lineTo(23, 82);
  ctx.lineTo(21, 102);
  ctx.lineTo(13, 96);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(W - 15, 74);
  ctx.lineTo(W - 23, 82);
  ctx.lineTo(W - 21, 102);
  ctx.lineTo(W - 13, 96);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Side mirrors
  ctx.fillStyle = livery.primary;
  drawRoundedRect(ctx, 9, 60, 8, 6, 2);
  ctx.fill();
  drawRoundedRect(ctx, W - 17, 60, 8, 6, 2);
  ctx.fill();

  // Panoramic tinted cockpit canopy
  const glassGrad = ctx.createLinearGradient(cx, 48, cx, 118);
  glassGrad.addColorStop(0, '#1E293B');
  glassGrad.addColorStop(0.45, '#0F172A');
  glassGrad.addColorStop(1, '#020617');

  ctx.fillStyle = glassGrad;
  ctx.beginPath();
  ctx.moveTo(cx, 50);
  ctx.bezierCurveTo(W - 24, 52, W - 21, 70, W - 24, 102);
  ctx.quadraticCurveTo(cx, 120, 24, 102);
  ctx.bezierCurveTo(21, 70, 24, 52, cx, 50);
  ctx.closePath();
  ctx.fill();

  // Windshield specular gloss streak
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.moveTo(31, 61);
  ctx.quadraticCurveTo(cx, 54, W - 31, 61);
  ctx.lineTo(W - 33, 68);
  ctx.quadraticCurveTo(cx, 62, 33, 68);
  ctx.closePath();
  ctx.fill();

  // Roof dome panel
  ctx.fillStyle = livery.primary;
  drawRoundedRect(ctx, 31, 72, W - 62, 26, 8);
  ctx.fill();
  ctx.fillStyle = livery.stripe;
  ctx.fillRect(cx - 5, 72, 3, 26);
  ctx.fillRect(cx + 2, 72, 3, 26);

  // Rear engine glass slats
  ctx.fillStyle = '#0F172A';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(31 + i * 1, 104 + i * 6, W - 62 - i * 2, 3);
  }

  // Sharp LED headlights
  ctx.fillStyle = '#FEF9C3';
  ctx.beginPath();
  ctx.moveTo(21, 24);
  ctx.lineTo(34, 18);
  ctx.lineTo(32, 28);
  ctx.lineTo(20, 32);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(W - 21, 24);
  ctx.lineTo(W - 34, 18);
  ctx.lineTo(W - 32, 28);
  ctx.lineTo(W - 20, 32);
  ctx.closePath();
  ctx.fill();

  // Rear carbon GT wing + endplates
  ctx.fillStyle = '#0F172A';
  drawRoundedRect(ctx, 13, 141, W - 26, 12, 3);
  ctx.fill();
  ctx.fillStyle = livery.accent;
  ctx.fillRect(13, 141, 4, 12);
  ctx.fillRect(W - 17, 141, 4, 12);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(18, 142, W - 36, 2);

  // Rear taillights + twin exhaust tips
  ctx.fillStyle = '#EF4444';
  ctx.fillRect(20, 154, 18, 3);
  ctx.fillRect(W - 38, 154, 18, 3);

  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(cx - 10, 155, 6, 4);
  ctx.fillRect(cx + 4, 155, 6, 4);

  scene.textures.addCanvas(key, canvas);
}

function generateAsphaltTexture(scene: Phaser.Scene): void {
  const key = 'asphalt_tile';
  if (scene.textures.exists(key)) return;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#252A33';
  ctx.fillRect(0, 0, size, size);

  // Subtle deterministic mineral aggregate grain
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 650; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const light = rand() > 0.5;
    ctx.fillStyle = light ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x, y, rand() > 0.8 ? 2 : 1, 1);
  }
  scene.textures.addCanvas(key, canvas);
}

function generateTurfTexture(scene: Phaser.Scene): void {
  const key = 'turf_tile';
  if (scene.textures.exists(key)) return;
  const W = 64;
  const H = 64;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#1E5438';
  ctx.fillRect(0, 0, W, 32);
  ctx.fillStyle = '#235F40';
  ctx.fillRect(0, 32, W, 32);

  // Subtle blade specks
  let seed = 9182;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 110; i++) {
    const x = Math.floor(rand() * W);
    const y = Math.floor(rand() * H);
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(x, y, 1, 2);
  }
  scene.textures.addCanvas(key, canvas);
}

function generateBoostPadTexture(scene: Phaser.Scene): void {
  const key = 'prop_boost';
  if (scene.textures.exists(key)) return;
  const W = 56;
  const H = 68;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = 'rgba(14, 165, 233, 0.22)';
  drawRoundedRect(ctx, 4, 4, W - 8, H - 8, 8);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#38BDF8';
  ctx.stroke();

  const drawChevron = (cy: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(15, cy + 9);
    ctx.lineTo(W / 2, cy - 6);
    ctx.lineTo(W - 15, cy + 9);
    ctx.stroke();
  };

  drawChevron(20, '#FDE047');
  drawChevron(36, '#38BDF8');
  drawChevron(52, '#E0F2FE');

  scene.textures.addCanvas(key, canvas);
}

function generateObstacleTextures(scene: Phaser.Scene): void {
  // Traffic cone / bollard
  if (!scene.textures.exists('prop_cone')) {
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 48;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(26, 28, 13, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#EA580C';
    drawRoundedRect(ctx, 11, 12, 26, 26, 5);
    ctx.fill();

    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.arc(24, 24, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(24, 24, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#EA580C';
    ctx.beginPath();
    ctx.arc(24, 24, 3.5, 0, Math.PI * 2);
    ctx.fill();
    scene.textures.addCanvas('prop_cone', c);
  }

  // Oil slick
  if (!scene.textures.exists('prop_oil')) {
    const c = document.createElement('canvas');
    c.width = 56;
    c.height = 48;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(28, 24, 4, 28, 24, 24);
    grad.addColorStop(0, '#090D16');
    grad.addColorStop(0.65, '#1E1B4B');
    grad.addColorStop(0.9, 'rgba(16, 185, 129, 0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(28, 24, 22, 16, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(16, 30, 11, 8, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.ellipse(22, 18, 7, 3, -0.35, 0, Math.PI * 2);
    ctx.fill();
    scene.textures.addCanvas('prop_oil', c);
  }

  // Hazard barrier
  if (!scene.textures.exists('prop_barrier')) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    drawRoundedRect(ctx, 6, 8, 54, 20, 4);
    ctx.fill();

    drawRoundedRect(ctx, 4, 5, 56, 20, 4);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#DC2626';
    for (let x = -12; x < 72; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 8, 0);
      ctx.lineTo(x + 2, 28);
      ctx.lineTo(x - 6, 28);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#1E293B';
    drawRoundedRect(ctx, 4, 5, 56, 20, 4);
    ctx.stroke();
    scene.textures.addCanvas('prop_barrier', c);
  }
}

function generateParticleTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists('fx_circle')) {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(8, 8, 1, 8, 8, 8);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.7)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 16);
    scene.textures.addCanvas('fx_circle', c);
  }

  if (!scene.textures.exists('fx_confetti')) {
    const c = document.createElement('canvas');
    c.width = 12;
    c.height = 8;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 12, 8);
    scene.textures.addCanvas('fx_confetti', c);
  }

  if (!scene.textures.exists('fx_shadow')) {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 168;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(48, 86, 12, 48, 86, 62);
    grad.addColorStop(0, 'rgba(0,0,0,0.52)');
    grad.addColorStop(0.6, 'rgba(0,0,0,0.28)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 96, 168);
    scene.textures.addCanvas('fx_shadow', c);
  }
}

export function registerRaceTextures(scene: Phaser.Scene): void {
  generateAsphaltTexture(scene);
  generateTurfTexture(scene);
  generateBoostPadTexture(scene);
  generateObstacleTextures(scene);
  generateParticleTextures(scene);
  for (const livery of CAR_LIVERIES) {
    generateSupercarTexture(scene, livery);
  }
}
