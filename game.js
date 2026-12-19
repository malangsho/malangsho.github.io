'use strict';
/* 좌표는 모두 원본 사진 기준 (1500 x 2000) */
const W = 1500, H = 2000;

/* ── 조절 포인트 ─────────────────────────────── */
const MAX_PULL = 250;   // 최대로 늘어나는 길이
const STIFF = 1000;     // 놓았을 때 튕기는 빠르기
const DAMP = 6.5;       // 작을수록 오래 출렁임
const cheeks = [        // 볼 중심, 잡히는 범위(rx, ry), 같이 늘어나는 범위(s)
  { x: 400, y: 720, rx: 250, ry: 200, s: 165 },
  { x: 1070, y: 715, rx: 260, ry: 200, s: 165 },
].map(c => ({ ...c, ax: c.x, ay: c.y, dx: 0, dy: 0, vx: 0, vy: 0, p: 0, vp: 0, id: null }));

const $ = id => document.getElementById(id);
const canvas = $('face'), msg = $('msg'), mute = $('mute');

/* ── 그리기: 사진을 촘촘한 그물로 만들어 볼 주변만 당김 ── */
let gl, uni, indexCount = 0;
const VS = `
attribute vec2 a; varying vec2 uv;
uniform vec4 c0, c1;            // 잡은 점 xy, 당긴 양 zw
uniform vec4 k;                 // 범위 s0 s1, 눌림 p0 p1
vec2 pull(vec4 c, float s, float p){
  vec2 q = a - c.xy; float w = exp(-dot(q,q)/(2.*s*s));
  return (c.zw + q*p)*w;
}
void main(){
  uv = a/vec2(${W}.,${H}.);
  float edge = smoothstep(0.,110.,a.x)*smoothstep(0.,110.,${W}.-a.x);
  vec2 q = a + (pull(c0,k.x,k.z)+pull(c1,k.y,k.w))*edge;
  gl_Position = vec4(q.x/${W / 2}.-1., 1.-q.y/${H / 2}., 0., 1.);
}`;
const FS = `precision mediump float; varying vec2 uv; uniform sampler2D t;
void main(){ gl_FragColor = texture2D(t, uv); }`;

function initGL(img) {
  gl = canvas.getContext('webgl', { alpha: false, antialias: false });
  if (!gl) return false;
  const pr = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(pr, sh);
  }
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(pr)); return false; }
  gl.useProgram(pr);

  const NX = 75, NY = 100, v = [], ix = [];
  for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) v.push(i / NX * W, j / NY * H);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const n = j * (NX + 1) + i;
    ix.push(n, n + 1, n + NX + 1, n + 1, n + NX + 2, n + NX + 1);
  }
  indexCount = ix.length;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(pr, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
  uni = Object.fromEntries(['c0', 'c1', 'k'].map(n => [n, gl.getUniformLocation(pr, n)]));
  return true;
}

function draw() {
  if (!gl || gl.isContextLost()) return;
  const [l, r] = cheeks;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.uniform4f(uni.c0, l.ax, l.ay, l.dx, l.dy);
  gl.uniform4f(uni.c1, r.ax, r.ay, r.dx, r.dy);
  gl.uniform4f(uni.k, l.s, r.s, l.p, r.p);
  gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
}

function resize() {
  const d = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(canvas.clientWidth * d);
  canvas.height = Math.round(canvas.clientHeight * d);
  draw();
}

/* ── 물리: 손가락을 따라가다가, 놓으면 용수철처럼 ── */
let raf = 0, last = 0;
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }
function tick(now) {
  const dt = Math.min((now - last) / 1000, .04); last = now;
  const N = 8, h = dt / N;
  let busy = false;
  for (const c of cheeks) {
    const held = c.id !== null;
    for (let i = 0; i < N; i++) {
      if (held) {
        const f = 1 - Math.exp(-30 * h);
        c.dx += (c.tx - c.dx) * f; c.dy += (c.ty - c.dy) * f;
        c.vx = c.vy = 0;
      } else {
        c.vx += (-STIFF * c.dx - DAMP * c.vx) * h; c.dx += c.vx * h;
        c.vy += (-STIFF * c.dy - DAMP * c.vy) * h; c.dy += c.vy * h;
      }
      c.vp += (STIFF * ((held ? .3 : 0) - c.p) - (held ? 30 : DAMP) * c.vp) * h; c.p += c.vp * h;
    }
    if (held || Math.hypot(c.dx, c.dy) > .4 || Math.hypot(c.vx, c.vy) > 8 || Math.abs(c.p) > .002 || Math.abs(c.vp) > .04) busy = true;
    else c.dx = c.dy = c.vx = c.vy = c.p = c.vp = 0;
  }
  draw();
  raf = busy ? requestAnimationFrame(tick) : 0;
}

/* ── 소리: voices.js에 담긴 음성 ── */
let ac, out, muted = false;
function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ac) {
    // 아이폰: 무음 스위치와 상관없이 미디어 소리로 재생 (iOS 16.4+)
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    ac = new AC();
    ac.onstatechange = guide;
    out = ac.createGain(); out.gain.value = muted ? 0 : .8;
    const comp = ac.createDynamicsCompressor();
    out.connect(comp).connect(ac.destination);
  }
  if (ac.state !== 'running') ac.resume().catch(() => {});
  return ac;
}
/* 아이폰은 '톡 누르기'에서만 소리를 허락하기도 해서, 켜질 때까지 손을 뗄 때마다 다시 시도 */
function unlock() {
  if (!audio() || ac.state === 'running') return;
  const s = ac.createBufferSource();
  s.buffer = ac.createBuffer(1, 1, 22050); s.connect(ac.destination); s.start(0);
}
for (const t of ['touchend', 'click', 'keydown']) document.addEventListener(t, unlock, true);
let pulled = false;
function guide() {                     // 소리가 아직 막혀 있으면 안내
  if (!pulled) return;
  const blocked = ac && ac.state !== 'running' && !muted && !document.hidden;
  msg.hidden = !blocked;
  if (blocked) msg.innerHTML = '화면을 톡 누르면<br>소리가 나요';
}
const LEVELS = [['1', '1-1'], ['2', '2-1'], ['3'], ['4'], ['5'], ['6']];  // 약 → 강, 여러 개면 번갈아
const STEPS = [.48, .58, .67, .74, .80];   // 다음 단계로 넘어가는 세기 (0~1). 사람이 보통 당기는 거리에 맞춤
const bufs = {}, turn = LEVELS.map(() => 0);
let playing = null, lastName = '';
const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
const decoder = Offline && new Offline(1, 1, 44100);
if (decoder) for (const [name, b64] of Object.entries(VOICES)) {
  const bytes = Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));
  decoder.decodeAudioData(bytes.buffer, b => { bufs[name] = b; }, () => console.error('음성을 읽지 못함:', name));
}
function speak(power) {
  let lv = STEPS.filter(s => power >= s).length;
  const choose = () => LEVELS[lv][turn[lv]++ % LEVELS[lv].length];
  let name = choose();
  if (name === lastName) {             // 같은 음성이 연달아 나오면 세기가 더 가까운 옆 단계로
    const up = lv < 5 ? STEPS[lv] - power : 9, down = lv > 0 ? power - STEPS[lv - 1] : 9;
    lv += up < down ? 1 : -1;
    name = choose();
  }
  lastName = name;
  if (!audio() || !bufs[name]) return;
  const t = ac.currentTime;
  if (playing) {                       // 앞 음성은 끊고 새 음성만
    playing.g.gain.setTargetAtTime(0, t, .012); playing.src.stop(t + .08);
  }
  const src = ac.createBufferSource(), g = ac.createGain();
  src.buffer = bufs[name]; src.connect(g).connect(out); src.start(t);
  const me = playing = { src, g, name };
  src.onended = () => { if (playing === me) playing = null; };
}

/* ── 만지기 (양손으로 두 볼 동시에 가능) ── */
let touched = false;
const pos = e => {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H];
};
const pick = (x, y) => cheeks.find(c => ((x - c.x) / c.rx) ** 2 + ((y - c.y) / c.ry) ** 2 < 1);

canvas.addEventListener('pointerdown', e => {
  const [x, y] = pos(e), c = pick(x, y);
  if (!c || c.id !== null) return;
  touched = true;
  audio();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  if (Math.hypot(c.dx, c.dy) < 12) { c.ax = x; c.ay = y; c.dx = c.dy = 0; }  // 출렁이는 중이면 잡은 점 유지
  Object.assign(c, { id: e.pointerId, sx: x, sy: y, ox: c.dx, oy: c.dy, tx: c.dx, ty: c.dy, far: 0, power: 0, max: MAX_PULL });
  canvas.classList.add('grab');
  wake();
});
canvas.addEventListener('pointermove', e => {
  const c = cheeks.find(c => c.id === e.pointerId);
  if (!c) return;
  const [x, y] = pos(e), mx = x - c.sx + c.ox, my = y - c.sy + c.oy;
  const len = Math.hypot(mx, my) || 1;
  const fx = x - c.sx, fy = y - c.sy, fl = Math.hypot(fx, fy) || 1;
  const inward = Math.max(0, (c.x < W / 2 ? fx : -fx) / fl), up = Math.max(0, -fy / fl);
  c.max = MAX_PULL * (1 - .5 * Math.min(1, Math.hypot(inward, up)));  // 눈·코 쪽으로는 덜 늘어남
  const d = c.max * (1 - Math.exp(-len / c.max));           // 멀리 당길수록 뻑뻑
  c.tx = mx / len * d; c.ty = my / len * d;
  c.far = Math.hypot(x - c.sx, y - c.sy);
  c.power = 1 - Math.exp(-c.far / c.max);                   // 음성 단계는 손가락이 움직인 거리로만 결정
});
function release(e) {
  const c = cheeks.find(c => c.id === e.pointerId);
  if (!c) return;
  c.id = null;
  canvas.classList.toggle('grab', cheeks.some(c => c.id !== null));
  if (e.type !== 'pointerup' && c.far < 25) return wake();   // 시스템이 끊은 당기기도 소리는 냄
  if (c.far < 25) c.vp += 9;           // 톡 누르면 볼만 말랑
  speak(c.power);
  if (c.far >= 25) { pulled = true; setTimeout(guide, 400); }
  if (navigator.vibrate) navigator.vibrate(12);
  wake();
}
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, release);

mute.addEventListener('click', () => {
  muted = !muted;
  mute.setAttribute('aria-pressed', muted);
  mute.setAttribute('aria-label', muted ? '소리 켜기' : '소리 끄기');
  if (out) out.gain.value = muted ? 0 : .8;
  guide();
});

/* X 인앱 브라우저: 아래로 당겨 닫기, 확대, 길게 누르기 메뉴 막기 */
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
for (const t of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(t, e => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) ac.suspend(); else ac.resume().catch(() => {});
});
addEventListener('resize', resize);

/* ── 시작 ── */
const img = new Image();
img.onload = () => {
  if (!initGL(img)) { canvas.style.backgroundImage = `url(${PHOTO})`; return; }
  resize();
  canvas.addEventListener('webglcontextlost', e => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => { initGL(img); draw(); });
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
    const hint = () => {               // 만지기 전까지 볼이 살짝 움찔
      if (touched) return;
      const c = cheeks[1]; c.vx = 1300; c.vy = 250; wake();
      setTimeout(hint, 3500);
    };
    setTimeout(hint, 700);
  }
};
img.src = PHOTO;
