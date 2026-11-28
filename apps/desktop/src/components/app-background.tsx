import { useEffect } from "react";
import workshop from "./pit-manager/workshop.webp";
import { usePersistedStore } from "@/lib/store";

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

  if (!image) {
    return (
      <div
        aria-hidden
        className='pointer-events-none absolute inset-x-0 top-0 z-0 h-[65vh] bg-contain bg-no-repeat opacity-55'
        data-pit-default-backdrop
        style={{
          backgroundImage: `url(${JSON.stringify(workshop)})`,
          backgroundPosition: "right top",
          maskImage: "linear-gradient(to bottom, black, transparent)",
        }}
      />
    );
  }

  return (
    <div
      aria-hidden
      className='pointer-events-none absolute inset-0 z-0 bg-cover bg-center'
      data-pit-custom-backdrop={opacity > 0 ? true : undefined}
      style={{
        backgroundImage: `url(${JSON.stringify(image)})`,
        opacity: opacity / 100,
        filter: blur ? `blur(${blur}px)` : undefined,
      }}
    />
  );
};

export default AppBackground;
