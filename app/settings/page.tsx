import { LangProvider } from "@/components/I18n";
import { SettingsPage } from "@/components/SettingsPage";

export const dynamic = "force-dynamic";

/** Page Réglages (#24) : /settings?tab=machine|modes|models|general */
export default function Settings() {
  return (
    <LangProvider>
      <SettingsPage />
    </LangProvider>
  );
}
