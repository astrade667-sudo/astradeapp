'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import TermsDialog from './TermsDialog';

interface TCGuardProps {
  children: React.ReactNode;
  initialTcAccepted: boolean;
}

export default function TCGuard({ children, initialTcAccepted }: TCGuardProps) {
  const router = useRouter();
  const [tcAccepted, setTcAccepted] = useState<boolean>(initialTcAccepted);

  const handleAccept = () => {
    setTcAccepted(true);
    // Refresh so server components re-render with the updated status
    router.refresh();
  };

  // Not accepted → block the app and show the T&C dialog. The status is
  // resolved on the server (see the (root) layout), so there is no loading
  // spinner and no client round-trip to the backend on every page load.
  if (!tcAccepted) {
    return (
      <>
        {/* Block all content */}
        <div className="min-h-screen bg-gray-900" />
        {/* Show T&C dialog */}
        <TermsDialog isOpen={true} onAccept={handleAccept} />
      </>
    );
  }

  // T&C accepted, render children
  return <>{children}</>;
}
