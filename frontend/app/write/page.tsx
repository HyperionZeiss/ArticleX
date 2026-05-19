import { Suspense } from "react";
import { WriteScreen } from "@/app/components/write-screen";

export default function WritePage() {
  return (
    <Suspense fallback={null}>
      <WriteScreen />
    </Suspense>
  );
}
