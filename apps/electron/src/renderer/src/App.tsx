import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useAppInfo } from "./hooks/useAppInfo";
import { strings } from "./lib/strings";

// M0 placeholder: proves IPC works and that Bangla/Hindi render in the UI font (SPEC-001 R17)
function App() {
  const info = useAppInfo();

  return (
    <main className="flex min-h-svh items-center justify-center p-8">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <CardTitle className="text-3xl">{strings.appName}</CardTitle>
          <CardDescription>{strings.tagline}</CardDescription>
        </CardHeader>

        <CardContent>
          <section aria-label={strings.languagesHeading} className="flex justify-center gap-3">
            {LANGUAGE_CODES.map((code) => (
              <Badge key={code} lang={code} variant="outline" className="h-auto px-4 py-2 text-xl">
                {LANGUAGES[code].nativeName}
              </Badge>
            ))}
          </section>
        </CardContent>

        <CardFooter className="flex-col gap-2 text-muted-foreground">
          <p className="text-sm">{info ? `${strings.version} ${info.version}${info.isDev ? ` · ${strings.devMode}` : ""}` : "…"}</p>
          <p className="text-xs">{strings.milestone}</p>
        </CardFooter>
      </Card>
    </main>
  );
}

export { App };
