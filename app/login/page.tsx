import { LangProvider } from "@/components/I18n";
import { LoginPage } from "@/components/LoginPage";

export const dynamic = "force-dynamic";

export default function Login() {
  return (
    <LangProvider>
      <LoginPage />
    </LangProvider>
  );
}
