import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { getCurrentUser } from 'aws-amplify/auth';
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
import { TeacherLoginPage } from './pages/timekeeper/TeacherLoginPage';
import { TeacherHomePage } from './pages/timekeeper/TeacherHomePage';

/** Protege las rutas del organizador con la sesión de Cognito. */
function RequireOrganizer({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [state, setState] = useState<'checking' | 'ok' | 'no'>('checking');

  useEffect(() => {
    getCurrentUser()
      .then(() => setState('ok'))
      .catch(() => setState('no'));
  }, [location.pathname]);

  if (state === 'checking') return <Spinner label="Verificando sesión…" />;
  if (state === 'no') return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

/** Protege las rutas del cronometrista: exige haber ingresado con el código de la competencia. */
function RequireTeacher({ children }: { children: ReactNode }) {
  if (!getTeacherSession()) return <Navigate to="/profesor/ingresar" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      {/* Inscripción pública desde el QR */}
      <Route path="/inscripcion/:id" element={<InscripcionPage />} />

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
