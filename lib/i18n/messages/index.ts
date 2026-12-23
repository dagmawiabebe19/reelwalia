import type { Locale } from "@/lib/i18n/config";
import type { Messages } from "@/lib/i18n/translate";
import es from "./es.json";
import fr from "./fr.json";
import am from "./am.json";
import sw from "./sw.json";
import ja from "./ja.json";
import ko from "./ko.json";
import zh from "./zh.json";
import pt from "./pt.json";
import de from "./de.json";
import da from "./da.json";
import pl from "./pl.json";
import vi from "./vi.json";
import fil from "./fil.json";

/** Server only: the browser receives just the visitor's language. */
export const MESSAGES: Partial<Record<Locale, Messages>> = { es, fr, am, sw, ja, ko, zh, pt, de, da, pl, vi, fil };
