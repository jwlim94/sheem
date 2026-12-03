import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import './App.css';

const RainWorld = lazy(() => import('./rain/RainWorld'));
const SheemApp = lazy(() =>
  import('./sheem/SheemApp').then((m) => ({ default: m.SheemApp }))
);
const Playground = lazy(() =>
  import('./playground/Playground').then((m) => ({ default: m.Playground }))
);
const Lab = lazy(() =>
  import('./playground/Lab').then((m) => ({ default: m.Lab }))
);
const CharacterTest = lazy(() =>
  import('./playground/CharacterTest').then((m) => ({
    default: m.CharacterTest,
  }))
);
const Vanilla = lazy(() =>
  import('./sheem/_vanilla/SheemAppVanilla').then((m) => ({
    default: m.SheemAppVanilla,
  }))
);
const MovementPrototype = lazy(() =>
  import('./sheem/MovementPrototype').then((m) => ({
    default: m.MovementPrototype,
  }))
);
const RabbitPreview = lazy(() =>
  import('./sheem/characters/RabbitPreview').then((m) => ({
    default: m.RabbitPreview,
  }))
);
const RabbitWalk = lazy(() =>
  import('./sheem/characters/RabbitWalk').then((m) => ({
    default: m.RabbitWalk,
  }))
);
// On a touch screen (phones, tablets), /portfolio is a video of the desktop
// page instead of the 3D scene (PhoneVideo.tsx). ?3d keeps the scene there,
// ?video shows the video anywhere.
const onTouch = () => {
  const q = new URLSearchParams(location.search);
  if (q.has('video')) return true;
  if (q.has('3d')) return false;
  return matchMedia('(pointer: coarse)').matches;
};
const RoomPortfolio = lazy(() =>
  onTouch()
    ? import('./portfolio/room/PhoneVideo')
    : import('./portfolio/room/RoomPortfolio')
);
const StoryPortfolio = lazy(() => import('./portfolio/story/StoryPortfolio'));
const FilmPortfolio = lazy(() => import('./portfolio/film/FilmPortfolio'));
const StudentPreview = lazy(
  () => import('./portfolio/character/StudentPreview')
);
const ExpeditionPortfolio = lazy(
  () => import('./portfolio/expedition/ExpeditionPortfolio')
);
const UniversePortfolio = lazy(
  () => import('./portfolio/universe/UniversePortfolio')
);
const Portfolio = lazy(() => import('./portfolio/Portfolio'));

function App() {
  return (
    <BrowserRouter>
      <Suspense
        fallback={
          <div role="status" style={{ padding: 32, color: '#fff' }}>
            Loading…
          </div>
        }
      >
        <Routes>
          {/* "/" is the rain world; everything that was reachable from the old
              "/" moved under /legacy on 2026-12-03 (docs/rain-world.md). */}
          <Route path="/" element={<RainWorld />} />
          <Route path="/legacy" element={<SheemApp />} />
          {/* The room story is the portfolio (2026-11-24, the user's call);
              the island prototype that had /portfolio moved to /7. */}
          <Route path="/portfolio" element={<RoomPortfolio />} />
          <Route path="/portfolio/7" element={<Portfolio />} />
          <Route path="/portfolio/6" element={<StoryPortfolio />} />
          <Route path="/portfolio/4" element={<FilmPortfolio />} />
          <Route path="/portfolio/character" element={<StudentPreview />} />
          <Route path="/portfolio/5" element={<StudentPreview />} />
          <Route path="/portfolio/3" element={<ExpeditionPortfolio />} />
          <Route path="/portfolio/2" element={<UniversePortfolio />} />
          <Route path="/legacy/vanilla" element={<Vanilla />} />
          <Route path="/legacy/playground/movement" element={<MovementPrototype />} />
          <Route path="/legacy/playground" element={<Playground />} />
          <Route path="/legacy/playground/lab" element={<Lab />} />
          <Route path="/legacy/playground/character" element={<CharacterTest />} />
          <Route path="/legacy/playground/rabbit/walk" element={<RabbitWalk />} />
          <Route path="/legacy/playground/rabbit" element={<RabbitPreview />} />
          {/* vercel.json serves index.html for every path, so unknown ones
              land here rather than on a blank page. */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
export default App;
