import { Suspense } from "react";
import { ResetPasswordScreen } from "@/app/components/reset-password-screen";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<ResetPasswordFallback />}>
      <ResetPasswordScreen />
    </Suspense>
  );
}

function ResetPasswordFallback() {
  return (
    <main className="grid min-h-screen place-items-center bg-transparent px-4 text-app-text">
      <div className="text-sm font-semibold text-app-muted">Loading reset form...</div>
    </main>
  );
}
