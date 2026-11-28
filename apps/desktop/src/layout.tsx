import { Dialog } from "@deadlock-mods/ui/components/dialog";
import {
  SidebarInset,
  SidebarProvider,
} from "@deadlock-mods/ui/components/sidebar";
import { Toaster } from "@deadlock-mods/ui/components/sonner";
import AppBackground from "./components/app-background";
import { BisectRenderer } from "./components/bisect/bisect-renderer";
import { BulkActionRecapDialog } from "./components/my-mods/bulk-action-recap-dialog";
import { FeatureHintsRenderer } from "./components/feature-hints/feature-hints-renderer";
import { AppSidebar } from "./components/layout/app-sidebar";
import { BottomBar } from "./components/layout/bottom-bar";
import { CatalogSyncProgress } from "./components/layout/catalog-sync-progress";
import { GameConfigBanner } from "./components/layout/game-config-banner";
import { GlobalFileDrop } from "./components/layout/global-file-drop";
import { AddModDialog } from "./components/mod-creation/add-mod-dialog";
import { LaunchOverlay } from "./components/layout/launch-overlay";
import { useWorkspaceGame } from "./components/pit-manager/game-switcher";
import { Titlebar } from "./components/layout/titlebar";
import { WhatsNewDialog } from "./components/layout/whats-new-dialog";
import { GlobalAudioPlayer } from "./components/global-audio-player";
import { ScrollBackButtonProvider } from "./contexts/scroll-back-button-context";
import { useExternalPluginNotifications } from "./hooks/use-external-plugins";
import { usePageTracking } from "./hooks/use-page-tracking";
import { useWhatsNew } from "./hooks/use-whats-new";

export const Layout = ({ children }: { children: React.ReactNode }) => {
  const deadlock = useWorkspaceGame() === "deadlock";
  const { showWhatsNew, markVersionAsSeen } = useWhatsNew();
  usePageTracking();
  useExternalPluginNotifications();

  return (
    <>
      <div className='relative isolate flex h-screen w-screen flex-col overflow-hidden'>
        <AppBackground />
        <ScrollBackButtonProvider>
          <SidebarProvider className='relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden'>
            <Titlebar />
            {deadlock && <GameConfigBanner />}
            {deadlock && <BisectRenderer />}
            <div className='relative flex min-h-0 flex-1 overflow-hidden'>
              <AppSidebar />
              <SidebarInset className='flex min-h-0 flex-1 flex-col bg-transparent'>
                <div className='relative z-[2] flex min-h-0 flex-1 flex-col overflow-hidden'>
                  {deadlock && <CatalogSyncProgress />}
                  {children}
                </div>
              </SidebarInset>
              {deadlock && <LaunchOverlay />}
            </div>
            <BottomBar />
          </SidebarProvider>
        </ScrollBackButtonProvider>
      </div>
      <Toaster
        offset={{ top: 52, right: 16 }}
        position='top-right'
        visibleToasts={3}
      />
      <GlobalAudioPlayer />
      <FeatureHintsRenderer />
      {deadlock && <GlobalFileDrop />}
      <AddModDialog />
      <BulkActionRecapDialog action='disable' />
      <BulkActionRecapDialog action='delete' />

      <Dialog
        onOpenChange={(open) => !open && markVersionAsSeen()}
        open={showWhatsNew}>
        <WhatsNewDialog onClose={markVersionAsSeen} />
      </Dialog>
    </>
  );
};
