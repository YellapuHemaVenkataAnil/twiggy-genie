import { useEffect, useState } from "react";

/** Shown only when the browser offers to install the app. The wrapper keeps the header's right side aligned. */
export function InstallButton() {
  const [offer, setOffer] = useState<any>();
  useEffect(() => {
    const keep = (event: Event) => {
      event.preventDefault();
      setOffer(event);
    };
    const done = () => setOffer(undefined);
    window.addEventListener("beforeinstallprompt", keep);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", keep);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  return (
    <span className="ml-auto">
      {offer && (
        <button
          className="btn-quiet"
          onClick={() => {
            offer.prompt();
            setOffer(undefined);
          }}
        >
          Install app
        </button>
      )}
    </span>
  );
}
