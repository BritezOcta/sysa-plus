import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { ticketsApi } from "../../api/tickets.api";
import { useAuth, useAuthenticatedUser } from "../../auth/AuthContext";
import { APP_ROUTES, ROLE_LABELS } from "../../constants";
import { getUserFullName, getUserInitials } from "../../helpers/UserDisplayHelper";
import NotificationBell from "../ui/NotificationBell";
import { AppShell } from "./AppShell";
import type { NavGroup, NavItem } from "./navTypes";
import { ADMIN_HOME, ADMIN_NAV_GROUPS, TEACHER_HOME, TEACHER_NAV_GROUPS } from "./roleNav";

/** Marco de Administrador o Profesor, con modo claro y oscuro (la preferencia se guarda en el navegador). */
function StaffShell({
  navGroups,
  homeItem,
  crumbRoot,
  badgeFor,
}: {
  navGroups: NavGroup[];
  homeItem: NavItem;
  crumbRoot: string;
  badgeFor?: (item: NavItem) => { text: string; warn: boolean } | null;
}) {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const user = useAuthenticatedUser();

  async function handleLogout() {
    await logout();
    navigate(APP_ROUTES.LOGIN, { replace: true });
  }

  return (
    <AppShell
      navGroups={navGroups}
      homeItem={homeItem}
      crumbRoot={crumbRoot}
      allowDarkMode
      badgeFor={badgeFor}
      user={{ name: getUserFullName(user), meta: ROLE_LABELS[user.role], initials: getUserInitials(user) }}
      onLogout={() => void handleLogout()}
      topbarExtra={<NotificationBell />}
    />
  );
}

export function AdminShell() {
  const [pendingTickets, setPendingTickets] = useState(0);
  const location = useLocation();

  useEffect(() => {
    let active = true;
    ticketsApi
      .getAdminPendingCount()
      .then((count) => {
        if (active) setPendingTickets(count);
      })
      .catch(() => {
        // Si falla el contador, no bloquea el shell.
      });
    return () => {
      active = false;
    };
  }, [location.pathname]);

  return (
    <StaffShell
      navGroups={ADMIN_NAV_GROUPS}
      homeItem={ADMIN_HOME}
      crumbRoot="Administración"
      badgeFor={(item) =>
        item.badge === "tickets" && pendingTickets > 0
          ? { text: String(pendingTickets), warn: true }
          : null
      }
    />
  );
}

export function TeacherShell() {
  return <StaffShell navGroups={TEACHER_NAV_GROUPS} homeItem={TEACHER_HOME} crumbRoot="Área docente" />;
}

/**
 * Cambio de contraseña de Profesor y Administrador. Con la contraseña restablecida
 * (mustChangePassword) se muestra sin menú: el backend rechaza cualquier otra pantalla.
 */
export function AccountShell() {
  const user = useAuthenticatedUser();
  // Se decide una sola vez al entrar: si cambiara al guardar, el formulario se volvería a montar
  // y se perdería el mensaje de "contraseña actualizada".
  const [bare] = useState(user.mustChangePassword);
  if (bare) return <Outlet />;
  return user.role === "ADMINISTRADOR" ? <AdminShell /> : <TeacherShell />;
}
