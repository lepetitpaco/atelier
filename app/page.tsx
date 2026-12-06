import { Atelier } from "@/components/Atelier";
import { LangProvider } from "@/components/I18n";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <LangProvider>
      <Atelier />
    </LangProvider>
  );
}
