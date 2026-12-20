import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { currentAccountKind, type AccountKind } from './auth';
import { getTeacherSession } from './session';
import { Spinner } from './components/ui';
import { AdminLayout } from './pages/admin/AdminLayout';
import { LoginPage } from './pages/admin/LoginPage';
import { CompetitionsListPage } from './pages/admin/CompetitionsListPage';
import { CompetitionFormPage } from './pages/admin/CompetitionFormPage';
import { CompetitionDetailPage } from './pages/admin/CompetitionDetailPage';
import { GlobalStatsPage } from './pages/admin/GlobalStatsPage';
import { SwimmersPage } from './pages/admin/SwimmersPage';
import { ScreenPage } from './pages/admin/ScreenPage';
import { StopwatchPage } from './pages/timekeeper/StopwatchPage';
import { InscripcionPage } from './pages/public/InscripcionPage';
import { PublicLivePage } from './pages/public/PublicLivePage';
import { TeacherLoginPage } from './pages/timekeeper/TeacherLoginPage';
import { TeacherHomePage } from './pages/timekeeper/TeacherHomePage';
import { MyLanesPage } from './pages/timekeeper/MyLanesPage';
import { ExternalRoundPage } from './pages/timekeeper/ExternalRoundPage';
import { ApprovalGate } from './pages/timekeeper/ApprovalGate';
import { CompetitorLoginPage } from './pages/competitor/CompetitorLoginPage';
import { CompetitorLinkPage } from './pages/competitor/CompetitorLinkPage';
import { CompetitorHomePage } from './pages/competitor/CompetitorHomePage';
import { CompetitorGalleryPage } from './pages/competitor/CompetitorGalleryPage';

/** Protege las rutas del organizador: sesión de Cognito con el grupo `organizadores`. */
function RequireOrganizer({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [kind, setKind] = useState<AccountKind | 'checking'>('checking');

  useEffect(() => {
    let active = true;
    currentAccountKind({ refreshIfNoGroup: true }).then((value) => active && setKind(value));
    return () => {
      active = false;
    };
  }, [location.pathname]);

  if (kind === 'checking') return <Spinner label="Verificando sesión…" />;
  if (kind === 'none') return <Navigate to="/admin/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  // Cuenta de competidor: no entra al panel de administración, va a su propio panel.
  if (kind === 'competitor') return <Navigate to="/competidor" replace />;
  return <>{children}</>;
}

/** Protege el panel del competidor: sesión de Cognito sin el grupo de organizadores (la vinculación al DNI se resuelve adentro). */
function RequireCompetitor({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [kind, setKind] = useState<AccountKind | 'checking'>('checking');

  useEffect(() => {
    let active = true;
    currentAccountKind().then((value) => active && setKind(value));
    return () => {
      active = false;
    };
  }, [location.pathname]);

  if (kind === 'checking') return <Spinner label="Verificando sesión…" />;
  if (kind === 'none') return <Navigate to="/competidor/ingresar" replace state={{ from: `${location.pathname}${location.search}` }} />;
  // Una cuenta de organizador no entra al panel del competidor (evita vincular un DNI por error).
  if (kind === 'organizer') return <Navigate to="/admin" replace />;
  return <>{children}</>;
}

/** Protege las rutas del cronometrista: exige haber ingresado con el código de la competencia. */
function RequireTeacher({ children }: { children: ReactNode }) {
  if (!getTeacherSession()) return <Navigate to="/profesor/ingresar" replace />;
  return <ApprovalGate>{children}</ApprovalGate>;
}

export default function App() {
  return (
    <Routes>
      {/* Inscripción pública desde el QR */}
      <Route path="/inscripcion/:id" element={<InscripcionPage />} />

      {/* Seguimiento en vivo para el público (sin login) */}
      <Route path="/en-vivo/:id" element={<PublicLivePage />} />

      {/* Competidor: cuenta propia vinculada a su DNI */}
      <Route path="/competidor/ingresar" element={<CompetitorLoginPage />} />
      <Route
        path="/competidor/vincular"
        element={
          <RequireCompetitor>
            <CompetitorLinkPage />
          </RequireCompetitor>
        }
      />
      <Route
        path="/competidor"
        element={
          <RequireCompetitor>
            <CompetitorHomePage />
          </RequireCompetitor>
        }
      />
      <Route
        path="/competidor/galeria/:id"
        element={
          <RequireCompetitor>
            <CompetitorGalleryPage />
          </RequireCompetitor>
        }
      />

      {/* Organizador */}
      <Route path="/admin/login" element={<LoginPage />} />
      <Route
        path="/admin"
        element={
          <RequireOrganizer>
            <AdminLayout />
          </RequireOrganizer>
        }
      >
        <Route index element={<Navigate to="competencias" replace />} />
        <Route path="competencias" element={<CompetitionsListPage />} />
        <Route path="competencias/nueva" element={<CompetitionFormPage />} />
        <Route path="competencias/:id" element={<CompetitionDetailPage />} />
        <Route path="competencias/:id/editar" element={<CompetitionFormPage />} />
        <Route path="competencias/:id/cronometro" element={<StopwatchPage mode="organizer" />} />
        <Route path="estadisticas" element={<GlobalStatsPage />} />
        <Route path="nadadores" element={<SwimmersPage />} />
      </Route>

      {/* Pantalla para el público (ventana aparte, sin el menú del panel) */}
      <Route
        path="/admin/competencias/:id/pantalla"
        element={
          <RequireOrganizer>
            <ScreenPage />
          </RequireOrganizer>
        }
      />

      {/* Cronometrista (código de la competencia) */}
      <Route path="/profesor/ingresar" element={<TeacherLoginPage />} />
      <Route
        path="/profesor"
        element={
          <RequireTeacher>
            <TeacherHomePage />
          </RequireTeacher>
        }
      />
      <Route
        path="/profesor/competencias/:id/carriles"
        element={
          <RequireTeacher>
            <MyLanesPage />
          </RequireTeacher>
        }
      />
      <Route
        path="/profesor/competencias/:id/equipos"
        element={
          <RequireTeacher>
            <ExternalRoundPage />
          </RequireTeacher>
        }
      />
      <Route
        path="/profesor/competencias/:id/cronometro"
        element={
          <RequireTeacher>
            <StopwatchPage mode="teacher" />
          </RequireTeacher>
        }
      />

      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}
