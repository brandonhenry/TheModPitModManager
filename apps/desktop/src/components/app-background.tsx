import { useEffect } from "react";
import { createPortal } from "react-dom";
import workshop from "./pit-manager/workshop.webp";
import { usePersistedStore } from "@/lib/store";

/** Paints the user's background image behind the app, above any theme backdrop. */
const AppBackground = () => {
  const {
    image,
    opacity,
    blur,
    includeSidebar,
    includeTopBar,
    includeBottomBar,
  } = usePersistedStore((state) => state.appBackground);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle(
      "app-background-sidebar",
      Boolean(image) && includeSidebar,
    );
    root.classList.toggle(
      "app-background-top-bar",
      Boolean(image) && includeTopBar,
    );
    root.classList.toggle(
      "app-background-bottom-bar",
      Boolean(image) && includeBottomBar,
    );
    return () => {
      root.classList.remove("app-background-sidebar");
      root.classList.remove(
        "app-background-top-bar",
        "app-background-bottom-bar",
      );
    };
  }, [image, includeSidebar, includeTopBar, includeBottomBar]);

  return createPortal(
    <div
      aria-hidden
      style={{
        position: "fixed",
        inset: 0,
        backgroundImage: image
          ? `url(${JSON.stringify(image)})`
          : `linear-gradient(180deg, transparent, hsl(var(--background)) 62vh), url(${JSON.stringify(workshop)})`,
        backgroundSize: image ? "cover" : "100% 65vh, auto 65vh",
        backgroundPosition: image ? "center" : "right top",
        backgroundRepeat: "no-repeat",
        pointerEvents: "none",
        opacity: image ? opacity / 100 : 0.55,
        filter: image && blur ? `blur(${blur}px)` : undefined,
        zIndex: 0,
      }}
    />,
    document.body,
  );
};

export default AppBackground;
