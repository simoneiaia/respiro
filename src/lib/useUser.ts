"use client";

import { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "./firebase/client";
import { recordLogin } from "./firebase/preferences";

/** Evita di registrare l'accesso a ogni componente che usa useUser nella stessa pagina. */
const recordedThisPage = new Set<string>();

export interface UseUser {
  user: User | null;
  loading: boolean;
  configured: boolean;
}

export function useUser(): UseUser {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const configured = isFirebaseConfigured();

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) {
      setLoading(false);
      return;
    }

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
      if (u && !recordedThisPage.has(u.uid)) {
        recordedThisPage.add(u.uid);
        // Best effort: un errore qui non deve bloccare l'app.
        recordLogin(u.uid).catch(() => recordedThisPage.delete(u.uid));
      }
    });
    return unsub;
  }, []);

  return { user, loading, configured };
}
