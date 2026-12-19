"use client";

import { useEffect, useState } from "react";

/**
 * Jeugdmodus: is the signed-in session a pupil under 18 (school code)? The server enforces the rules; the studio
 * only uses this to hide what a pupil cannot use (publishing for fans, the page for artists).
 */
export function useYouth(): boolean {
  const [youth, setYouth] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/access", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { youth?: boolean } | null) => { if (active) setYouth(j?.youth === true); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return youth;
}
