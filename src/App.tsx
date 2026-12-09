import { useCallback, useEffect, useState } from 'react';
import HomePage from '../app/page.tsx';
import RoomPage from '../app/room/[id]/page.tsx';
import { ExpiredRoomView } from '../components/ExpiredRoomView.tsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { stripBasePath, withBasePath } from '../lib/routing.ts';

function getCurrentAppPath(): string {
  if (typeof window === 'undefined') return '/';
  return stripBasePath(window.location.pathname || '/');
}

function matchRoomId(appPath: string): string | null {
  const match = appPath.match(/^\/room\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function App() {
  const [appPath, setAppPath] = useState<string>(getCurrentAppPath);

  useEffect(() => {
    const handlePopState = () => {
      setAppPath(getCurrentAppPath());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextAppPath: string) => {
    const normalizedAppPath = stripBasePath(nextAppPath);
    const fullPath = withBasePath(normalizedAppPath);
    if (window.location.pathname !== fullPath) {
      window.history.pushState({}, '', fullPath);
    }
    setAppPath(normalizedAppPath);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  let content = <ExpiredRoomView onCreateNew={() => navigate('/')} />;
  if (appPath === '/' || appPath === '') {
    content = <HomePage onNavigate={navigate} />;
  } else {
    const roomId = matchRoomId(appPath);
    if (roomId) {
      content = <RoomPage roomId={roomId} onNavigate={navigate} />;
    }
  }

  return <ErrorBoundary>{content}</ErrorBoundary>;
}
