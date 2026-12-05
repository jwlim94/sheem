import { useCallback, useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { button, folder, Leva, monitor, useControls } from 'leva';
import { Atmosphere } from './atmosphere/Atmosphere';
import { ATMOSPHERE_DEFAULTS } from './atmosphere/skyState';
import { Greybox } from './Greybox';
import { Rain } from './weather/Rain';
import { Rig, type CameraMode } from './Rig';
import { DevOverlays } from './dev/DevOverlays';
import { DEV_TOOLS, devState, fmt } from './dev/devState';
import { SEATS, type Placed } from './layout';

// The rain world that owns "/" (docs/rain-world.md). This is the greybox
// stage: the camp laid out as boxes, with the developer panel for checking
// positions, sizes and what each seat sees. The earlier meadow and prototypes
// live under /legacy.
const NO_SEAT = '(없음)';
const SEAT_OPTIONS = [NO_SEAT, ...SEATS.map((v) => v.seat.label)];
const seatByLabel = (label: string) =>
  SEATS.find((v) => v.seat.label === label);

// ?cam=top|fly and ?seat=<seat id> open the page straight in that view, so a
// view can be linked to or screenshotted.
const QUERY = new URLSearchParams(location.search);
const START_SEAT = SEATS.find((v) => v.seat.id === QUERY.get('seat'));
const START_MODE: CameraMode = START_SEAT
  ? 'seat'
  : QUERY.has('view')
    ? 'fly'
    : QUERY.get('cam') === 'top' || QUERY.get('cam') === 'fly'
      ? (QUERY.get('cam') as CameraMode)
      : 'walk';

// ?phase=0..1 opens at that time of evening, ?clouds=0..1 with that much
// cloud, ?rain=0..1 with that much rain, ?wind=0..1 with that much wind.
const unit = (key: string, fallback: number) =>
  QUERY.has(key)
    ? Math.min(1, Math.max(0, Number(QUERY.get(key)) || 0))
    : fallback;
const START_PHASE = unit('phase', ATMOSPHERE_DEFAULTS.phase);
const START_CLOUDS = unit('clouds', ATMOSPHERE_DEFAULTS.clouds);

const copy = (text: string) => void navigator.clipboard?.writeText(text);

const hint: React.CSSProperties = {
  position: 'absolute',
  left: '50%',
  bottom: 24,
  transform: 'translateX(-50%)',
  font: '13px/1.5 system-ui, sans-serif',
  color: '#fff',
  background: 'rgba(10,16,24,0.6)',
  padding: '6px 12px',
  borderRadius: 6,
  pointerEvents: 'none',
  textAlign: 'center',
  whiteSpace: 'nowrap',
};

const card: React.CSSProperties = {
  position: 'absolute',
  left: '50%',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  display: 'grid',
  gap: 8,
  minWidth: 220,
  padding: 16,
  borderRadius: 12,
  font: '14px/1.5 system-ui, sans-serif',
  color: '#fff',
  background: 'rgba(14,22,32,0.88)',
  textAlign: 'center',
};
const choice: React.CSSProperties = {
  font: 'inherit',
  color: '#fff',
  background: '#3b6ea8',
  border: 0,
  borderRadius: 8,
  padding: '8px 12px',
  cursor: 'pointer',
};

const HELP: Record<CameraMode, string> = {
  walk: 'WASD 이동 · Shift 빠르게 · 드래그로 둘러보기',
  fly: 'WASD 이동 · Q/E 아래/위 · Shift 빠르게 · 드래그로 방향',
  top: 'WASD 이동 · 휠로 높이',
  seat: '드래그로 둘러보기 · E 나가기',
};

export default function RainWorld() {
  const [near, setNear] = useState<Placed | null>(null);
  // The place whose "alone or together" choice is open.
  const [asking, setAsking] = useState<Placed | null>(null);

  const [view, setView] = useControls('카메라', () => ({
    mode: {
      label: '모드',
      value: START_MODE,
      options: {
        걷기: 'walk',
        '자유 비행': 'fly',
        '위에서 보기': 'top',
        '자리 시점': 'seat',
      },
    },
    seat: {
      label: '자리',
      value: START_SEAT?.seat.label ?? NO_SEAT,
      options: SEAT_OPTIONS,
    },
    fov: { label: '화각', value: 55, min: 30, max: 90, step: 1 },
  }));

  const show = useControls('표시', {
    grid: { label: '격자 (5 m)', value: true },
    axes: { label: '축 (X 동, Z 남)', value: true },
    zones: { label: '구역 경계', value: true },
    seats: { label: '자리와 시점', value: true },
    labels: { label: '이름과 치수', value: true },
    grass: { label: '잔디', value: true },
    wireframe: { label: '지형 와이어프레임', value: false },
    workLight: { label: '작업용 조명', value: false },
  });

  const air = useControls('분위기', {
    phase: {
      label: '시간 (노을→밤)',
      value: START_PHASE,
      min: 0,
      max: 1,
      step: 0.01,
    },
    clouds: {
      label: '구름',
      value: START_CLOUDS,
      min: 0,
      max: 1,
      step: 0.01,
    },
    haze: {
      label: '안개',
      value: ATMOSPHERE_DEFAULTS.haze,
      min: 0,
      max: 0.03,
      step: 0.001,
    },
    twinkle: {
      label: '별 깜빡임',
      value: ATMOSPHERE_DEFAULTS.twinkle,
      min: 0,
      max: 2,
      step: 0.05,
    },
    galaxy: {
      label: '은하수',
      value: ATMOSPHERE_DEFAULTS.galaxy,
      min: 0,
      max: 3,
      step: 0.05,
    },
    wisps: {
      label: '높은 구름',
      value: unit('wisps', ATMOSPHERE_DEFAULTS.wisps),
      min: 0,
      max: 1,
      step: 0.01,
    },
  });

  const rain = useControls('비', {
    amount: {
      label: '세기',
      value: unit('rain', ATMOSPHERE_DEFAULTS.rain),
      min: 0,
      max: 1,
      step: 0.01,
    },
    wind: {
      label: '바람',
      value: unit('wind', ATMOSPHERE_DEFAULTS.wind),
      min: 0,
      max: 1,
      step: 0.01,
    },
  });

  const lamps = useControls('불빛', {
    parasol: { label: '파라솔', value: 1, min: 0, max: 1, step: 0.01 },
    tent: { label: '텐트', value: 1, min: 0, max: 1, step: 0.01 },
    cabin: { label: '오두막', value: 1, min: 0, max: 1, step: 0.01 },
  });

  useControls('좌표', {
    player: monitor(() => fmt(devState.player), { interval: 100 }),
    pointer: monitor(() => fmt(devState.pointer), { interval: 100 }),
    '캐릭터 좌표 복사': button(() => copy(fmt(devState.player))),
    '가리킨 좌표 복사 (C)': button(() => copy(fmt(devState.pointer))),
    성능: folder(
      {
        drawCalls: monitor(() => devState.calls, { interval: 250 }),
        triangles: monitor(() => devState.triangles, { interval: 250 }),
      },
      { collapsed: true }
    ),
  });

  // Picking a seat in the panel goes to it; leaving seat mode clears the pick.
  const picked = seatByLabel(view.seat);
  useEffect(() => {
    if (picked) setView({ mode: 'seat' });
  }, [picked, setView]);
  useEffect(() => {
    if (view.mode !== 'seat') setView({ seat: NO_SEAT });
  }, [view.mode, setView]);

  useEffect(() => {
    if (!DEV_TOOLS) return;
    const key = (e: KeyboardEvent) => {
      if (e.code === 'KeyC' && !e.metaKey && !e.ctrlKey)
        copy(fmt(devState.pointer));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const enterAlone = useCallback(
    (place: Placed) => {
      setAsking(null);
      setView({ seat: place.seats[0].label, mode: 'seat' });
    },
    [setView]
  );
  const leave = useCallback(
    () => setView({ mode: 'walk', seat: NO_SEAT }),
    [setView]
  );

  const chosen = view.mode as CameraMode;
  const mode: CameraMode = chosen === 'seat' && !picked ? 'walk' : chosen;

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#0b1420' }}>
      <Leva hidden={!DEV_TOOLS} titleBar={{ title: '개발자 도구' }} />
      <Canvas camera={{ fov: view.fov, near: 0.1, far: 4000 }}>
        <Atmosphere
          phase={air.phase}
          clouds={air.clouds}
          haze={air.haze}
          twinkle={air.twinkle}
          galaxy={air.galaxy}
          wisps={air.wisps}
          rain={rain.amount}
          workLight={DEV_TOOLS && show.workLight}
        />
        <Rain amount={rain.amount} wind={rain.wind} />
        <Greybox
          wireframe={DEV_TOOLS && show.wireframe}
          turf={show.grass}
          parasolLight={lamps.parasol}
          tentLight={lamps.tent}
          cabinLight={lamps.cabin}
          onPick={(place) => mode !== 'seat' && setAsking(place)}
        />
        <Rig
          mode={mode}
          seatId={picked?.seat.id ?? ''}
          fov={view.fov}
          onNear={setNear}
          onEnter={setAsking}
          onLeave={leave}
        />
        {DEV_TOOLS && <DevOverlays {...show} />}
      </Canvas>
      <div style={hint}>
        {mode === 'walk' && near && (
          <b>
            E 들어가기: {near.label}
            <br />
          </b>
        )}
        {mode === 'seat' && picked && (
          <b>
            {picked.seat.label}
            <br />
          </b>
        )}
        {HELP[mode]}
      </div>
      {asking && mode !== 'seat' && (
        <div style={card} role="dialog" aria-label={asking.label}>
          <b>{asking.label}</b>
          <button style={choice} onClick={() => enterAlone(asking)}>
            혼자 보기
          </button>
          {/* Shared rooms need the multiplayer service, which does not exist yet. */}
          <button
            style={{ ...choice, opacity: 0.45, cursor: 'default' }}
            disabled
          >
            같이 보기 (멀티플레이 연결 후)
          </button>
          <button
            style={{ ...choice, background: 'transparent' }}
            onClick={() => setAsking(null)}
          >
            닫기
          </button>
        </div>
      )}
    </div>
  );
}
