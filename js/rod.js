// 폰 = 낚싯대 손잡이. 폰을 세로로 쥐고 폰 위쪽이 낚싯대 끝 쪽
// 폰의 긴 축(위쪽) 방향을 세상 좌표로 바꿔서 → 세운 각도(pitch)와 좌우 방향(yaw)
// 폰을 쥔 방향(화면이 나를 보든 옆을 보든)은 상관없음: 긴 축은 β·α만으로 정해짐

const D = Math.PI / 180;
export const wrap180 = (a) => { a = ((a + 180) % 360 + 360) % 360 - 180; return a; };

// 기기 방향(α, β) → 긴 축의 세상 방향 (x 동, y 북, z 위)
export function rodAxis(alpha, beta) {
  const a = alpha * D, b = beta * D;
  return [-Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), Math.sin(b)];
}

// alpha0: '가운데 맞추기' 때 앞(게임 화면 쪽)을 가리킨 방향
// pitch: 0 = 앞으로 수평, 90 = 똑바로, 90 넘으면 어깨 뒤로, 음수 = 물 쪽 / yaw: 오른쪽이 +
export function rodPose(alpha, beta, alpha0) {
  const v = rodAxis(alpha, beta), a0 = alpha0 * D;
  const fx = -Math.sin(a0), fy = Math.cos(a0); // 앞
  const rx = fy, ry = -fx; // 오른쪽 (앞을 시계 방향으로 90°)
  const along = v[0] * fx + v[1] * fy, side = v[0] * rx + v[1] * ry;
  const pitch = Math.atan2(v[2], Math.hypot(along, side) * Math.sign(along || 1)) / D;
  // 좌우: 수평 성분의 방향. 거의 똑바로 세웠을 때는 의미가 없어서 0 쪽으로
  let yaw = Math.atan2(side, Math.abs(along)) / D;
  const flat = Math.hypot(along, side);
  if (flat < 0.25) yaw *= flat / 0.25;
  return { pitch, yaw };
}

export const CAST = {
  armPitch: 70, // 이만큼 세우거나 뒤로 젖히면 던질 준비
  swingRate: -220, // 앞으로 이만큼 빠르게(도/초) 휘두르면 던지는 중
  stopFrac: 0.35, // 휘두르던 속도가 가장 빠를 때의 이만큼 아래로 떨어지면 = 멈춘 순간 → 찌가 날아감
  maxSwing: 0.8, // 휘두르기 시작하고 이 시간(초) 지나면 그냥 날림
  minRate: 180, maxRate: 950, // 힘 0 ~ 1 로 바꾸는 휘두르는 속도 범위 (도/초)
  jerkRate: 230, // 이만큼 빠르게 위로 채면 '챔질'
};

// 던지기·챔질 알아채기 (폰에서 센서 값이 올 때마다 step)
export class SwingDetector {
  constructor(onCast, onJerk) {
    this.onCast = onCast; this.onJerk = onJerk;
    this.st = 'idle'; this.last = null; this.rate = 0; this.peak = 0; this.t0 = 0; this.jerkT = -1;
  }
  step(t, pitch, yaw) { // t: 초
    const L = this.last;
    this.last = { t, pitch, yaw };
    if (!L) return;
    const dt = t - L.t;
    if (dt <= 0.001 || dt > 0.25) { this.rate = 0; return; }
    const raw = (pitch - L.pitch) / dt;
    this.rate = this.rate * 0.35 + raw * 0.65; // 조금만 부드럽게 (빠른 휘두르기도 놓치지 않게)
    if (this.rate > CAST.jerkRate && t - this.jerkT > 0.5) { this.jerkT = t; this.onJerk && this.onJerk(this.rate); }
    if (this.st === 'idle') {
      if (pitch >= CAST.armPitch) this.st = 'armed';
    } else if (this.st === 'armed') {
      if (this.rate <= CAST.swingRate) { this.st = 'swing'; this.peak = this.rate; this.t0 = t; } else if (pitch < CAST.armPitch - 30) this.st = 'idle';
    } else if (this.st === 'swing') {
      if (this.rate < this.peak) this.peak = this.rate;
      if (this.rate > this.peak * CAST.stopFrac || pitch < -25 || t - this.t0 > CAST.maxSwing) {
        const sp = -this.peak, power = Math.min(1, Math.max(0.05, (sp - CAST.minRate) / (CAST.maxRate - CAST.minRate)));
        this.st = 'idle';
        this.onCast && this.onCast({ power, angle: Math.max(-15, Math.min(75, pitch)), yaw, speed: Math.round(sp) });
      }
    }
  }
}
