import { Routes, Route, Link } from 'react-router-dom';
import Navbar from './components/Navbar';
import { Fragment, useEffect } from 'react';
import { SIDE_SECTIONS, useSection } from './terms';
import LandingPage from './pages/LandingPage';
import ShowPage from './pages/ShowPage';
import SeasonPage from './pages/SeasonPage';
import LeagueLayout from './pages/LeagueLayout';
import HomePage from './pages/HomePage';
import CastPage from './pages/CastPage';
import ScoreboardPage from './pages/ScoreboardPage';
import TeamDetailPage from './pages/TeamDetailPage';
import LoginPage from './pages/LoginPage';
import JoinPage from './pages/JoinPage';
import MyPage from './pages/MyPage';
import StartPage, { StartDonePage } from './pages/StartPage';
import ManagePage from './pages/ManagePage';
import DraftPage from './pages/DraftPage';
import AdminPage from './pages/admin/AdminPage';
import GameStatePage from './pages/GameStatePage';
import RecapPage from './pages/RecapPage';
import HallOfFamePage from './pages/HallOfFamePage';
import BugReport from './components/BugReport';

export default function App() {
  const section = useSection();
  // Each section has its own name and skin; the class lets App.css re-theme everything under it.
  useEffect(() => {
    document.title = section.title;
    SIDE_SECTIONS.forEach(s => document.body.classList.toggle(s.theme, s.slug === section.slug));
  }, [section]);
  return (
    <div className="app">
      <Navbar />
      <main className="main-content">
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/hall-of-fame" element={<HallOfFamePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/join" element={<JoinPage />} />
          <Route path="/me" element={<MyPage />} />
          <Route path="/start" element={<StartPage />} />
          <Route path="/start/done" element={<StartDonePage />} />
          <Route path="/admin" element={<AdminPage />} />

          <Route path="/:showSlug" element={<ShowPage />} />
          <Route path="/:showSlug/:seasonNum" element={<SeasonPage />} />

          <Route path="/:showSlug/:seasonNum/leagues/:inviteCode" element={<LeagueLayout />}>
            <Route index element={<HomePage />} />
            <Route path="cast" element={<CastPage />} />
            <Route path="draft" element={<DraftPage />} />
            <Route path="manage" element={<ManagePage />} />
            <Route path="scoreboard" element={<ScoreboardPage />} />
            <Route path="gamestate" element={<GameStatePage />} />
            <Route path="recap" element={<RecapPage />} />
            <Route path="team/:id" element={<TeamDetailPage />} />
          </Route>
        </Routes>
      </main>
      <footer className="footer">
        <div className="footer-inner">
          <p className="footer-brand">{section.emoji} {section.title}</p>
          <p className="footer-links">
            <Link to={`/${section.slug}`} className="footer-link">Seasons</Link>
            <span className="footer-sep">·</span>
            {section.slug === 'survivor' ? (
              <>
                <Link to="/hall-of-fame" className="footer-link">Hall of Fame</Link>
                {SIDE_SECTIONS.map(s => (
                  <Fragment key={s.slug}>
                    <span className="footer-sep">·</span>
                    <Link to={`/${s.slug}`} className="footer-link">{s.label}</Link>
                  </Fragment>
                ))}
              </>
            ) : (
              <Link to="/" className="footer-link">Survivor</Link>
            )}
            <span className="footer-sep">·</span>
            <Link to="/login" className="footer-link">Sign in</Link>
          </p>
        </div>
      </footer>
      <BugReport />
    </div>
  );
}
