import {lazy, Suspense, useState} from "react";

// Its own download, fetched the first time it's opened.
const Dialog = lazy(() => import("./voice-settings-dialog"));

/** Voice & video settings (see voice-settings-dialog.tsx), loaded once first opened. */
export function VoiceSettingsDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  // Kept mounted after the first open, so closing animates.
  const [wasOpened, setWasOpened] = useState(isOpen);
  if (isOpen && !wasOpened) setWasOpened(true);
  if (!wasOpened) return null;
  return (
    <Suspense fallback={null}>
      <Dialog isOpen={isOpen} onOpenChange={onOpenChange} />
    </Suspense>
  );
}
