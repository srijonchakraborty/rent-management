import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../app/providers/AuthProvider";
import { completeLogin } from "../../lib/blocks/auth";
import { useT } from "../../lib/i18n/LocalizationProvider";
import { Alert } from "../../shared/ui/Alert";
import { LoadingScreen } from "../../shared/ui/LoadingScreen";

export function CallbackPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { refresh } = useAuth();
  const { t } = useT();
  const [error, setError] = useState<string | undefined>();
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    void (async () => {
      const result = await completeLogin(window.location.href);
      if (!result.ok) {
        setError(result.message || t("auth.failed"));
        return;
      }

      // Let the session check settle before leaving, so the target route
      // sees the real status instead of a stale "loading" or "unauthenticated".
      await refresh();
      onNavigate(result.returnTo);
    })();
  }, [onNavigate, refresh, t]);

  if (error) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h2>{t("auth.failed")}</h2>
          <Alert tone="error">{error}</Alert>
          <button className="primary-button auth-submit" onClick={() => onNavigate("/login")}>{t("auth.back")}</button>
        </div>
      </div>
    );
  }

  return <LoadingScreen />;
}
