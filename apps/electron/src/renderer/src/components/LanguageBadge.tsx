import { LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { Badge } from "@/components/ui/badge";

// SPEC-001 R17: a language name is always in its own script, tagged with its lang
function LanguageBadge({ language }: { language: LanguageCode }) {
  return (
    <Badge variant="outline" lang={language}>
      {LANGUAGES[language].nativeName}
    </Badge>
  );
}

export { LanguageBadge };
