// The host/runtime requires user consent before launching a user-scoped
// extension (`extension-launch` permission). Sessions running in Autopilot
// cannot show that prompt, so the launch is declined before any extension code
// runs. Extensions cannot relax session permissions themselves; this module
// turns the runtime failure into an actionable hint for the timeline.

const LAUNCH_PERMISSION_PATTERNS = [
    /denied-no-approval-rule-and-could-not-request-from-user/i,
    /could not launch/i,
    /extension-launch/i
];

export function isLaunchPermissionError(error) {
    const message = String(error?.message || error || "");
    return LAUNCH_PERMISSION_PATTERNS.some((pattern) => pattern.test(message));
}

export function extensionIdFromError(error) {
    const message = String(error?.message || error || "");
    const match = /Extension "([^"]+)" could not launch/i.exec(message);
    return match ? match[1] : null;
}

export function launchPermissionHint(lang, extensionId) {
    const name = extensionId || "context-detail";
    if (lang === "en") {
        return `Context detail could not start because the app requires approval to launch "${name}". Sessions running in Autopilot cannot show that prompt. Switch this session out of Autopilot (Interactive or Assisted), run /context-detail again and choose the always-allow option; or change the session permission mode to "Allow all". The approval is remembered for later sessions.`;
    }
    return `Context detail no pudo iniciarse porque la app exige aprobar el lanzamiento de "${name}". Las sesiones en modo Autopilot no pueden mostrar ese aviso. Cambia esta sesión fuera de Autopilot (Interactivo o Asistido), vuelve a ejecutar /context-detail y elige la opción de permitir siempre; o cambia el modo de permisos de la sesión a "Permitir todo". La aprobación queda recordada para las siguientes sesiones.`;
}
