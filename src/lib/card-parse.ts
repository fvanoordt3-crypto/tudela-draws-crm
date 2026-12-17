/**
 * Turn the text read from a business card into contact fields.
 *
 * Cards have no fixed layout, so this works from clues and then cross-checks
 * them: an email has "@", a phone has 10 digits, an address ends in "ST 12345",
 * a title has words like "buyer", the company usually matches the email domain
 * and the person's name usually matches the email's first part.
 *
 * The text reader makes typical mistakes (".corn" for ".com", "O" for "0", a
 * space for "_", a lost first letter). The common ones are repaired here. When
 * a field is a guess, was repaired from a weak reading, or two clues disagree,
 * it is listed in `flags` so the rep checks it before saving, or later.
 * Anything it cannot place is returned in `rest` so nothing is lost.
 *
 * Cards come in English, Italian, Spanish, French, German, Portuguese, Dutch
 * and other European languages: labels ("Tel", "Teléfono", "Móvil", "Portable",
 * "Handy", "Telemóvel"), job titles, company forms (S.L., SARL, GmbH, Lda, B.V.)
 * and European addresses ("Calle Mayor 23, 28013 Madrid") are all understood.
 * Accents are ignored when matching words, so "Teléfono" and "Telefono" are the same.
 */
import { PROVINCES } from "@/lib/provinces";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

export type CardField = "first_name" | "last_name" | "company" | "job_title" | "email" | "phone" | "mobile" | "city" | "province" | "website";

export interface CardFields {
  first_name: string;
  last_name: string;
  company: string;
  job_title: string;
  email: string;
  /** Office or main line. */
  phone: string;
  /** Mobile, when the card marks one. */
  mobile: string;
  fax: string;
  street: string;
  zip: string;
  city: string;
  province: string;
  website: string;
  /** Two-letter country code when the card shows a country outside the US ("ES", "IT"), else "". */
  country: string;
  rest: string[];
  /** Fields that should be checked by a person, with the reason. */
  flags: CardField[];
  reasons: Partial<Record<CardField, string>>;
  /**
   * For a flagged field, the corrected value the reader thinks is meant ("anna@bellafoods.com"
   * when it read "anna@bellafoods.co"). The form offers it as a one-tap fix; it is never saved on its own.
   */
  suggest?: Partial<Record<CardField, string>>;
}

export interface ParseOptions {
  /** Words the text reader was unsure of: fields containing them are flagged. */
  weak?: string[];
}

// --- Word lists ---------------------------------------------------------------

const ROLE = /\b(cheesemonger|monger|butcher|proprietor|proprietress|operator|svp|evp|avp|department|customer|service|inside|outside|logistics|brand|pastry|wine|grocery|fresh|manager|director|buyer|owner|co-?owner|president|ceo|cfo|coo|cto|cmo|vp|vice|chef|sous|founder|co-?founder|partner|coordinator|specialist|representative|rep|executive|head|merchandiser|principal|gm|supervisor|assistant|officer|associate|consultant|agent|broker|analyst|administrator|titolare|responsabile|direttore|direttrice|amministratore|socio|agente|commerciale|proprietario|proprietaria|presidente|cuoco|sommelier|lead|chairman|managing|senior|sr|jr|junior|regional|national|district|area|key|account|accounts|purchasing|procurement|sales|marketing|operations|category|business|development|acquisti|vendite|export|import|imports|merchandising|beverage|catering|deli|meat|cheese|seafood|store|events|culinary|cuisine|kitchen|general|food|f&b|de|gerente|director|directora|jefe|jefa|encargado|encargada|comprador|compradora|compras|ventas|comercial|propietario|propietaria|dueno|duena|fundador|fundadora|socio|socia|presidenta|consejero|delegado|delegada|asesor|asesora|gestor|gestora|representante|ejecutivo|ejecutiva|cocinero|cocina|jefe de cocina|administrador|administradora|coordinadora|tecnico|tecnica|exportacion|importacion|cuentas|clave|zona|general|adjunto|directeur|directrice|gerant|gerante|responsable|acheteur|acheteuse|achats|ventes|commercial|commerciale|fondateur|fondatrice|associe|associee|pdg|president|presidente|chef de cuisine|cuisinier|charge|chargee|affaires|conseiller|conseillere|attache|geschaftsfuhrer|geschaftsfuhrerin|geschaeftsfuehrer|inhaber|inhaberin|leiter|leiterin|einkauf|einkaufer|einkauferin|einkaufsleiter|einkaufsleiterin|verkauf|verkaufsleiter|vertrieb|vertriebsleiter|vorstand|prokurist|abteilungsleiter|kuchenchef|berater|beraterin|diretor|diretora|gerente|vendas|socio|proprietario|comprador|compradora|inkoper|eigenaar|directeur|verkoop|bedrijfsleider|chef-kok|kierownik|wlasciciel|dyrektor|vd|inkopschef|direttore commerciale|buyer|capo|addetto|addetta|referente|ufficio|amministratrice|fondatrice|chef di cucina)\b/gi;
const STRONG_ROLE = /\b(cheesemonger|butcher|proprietor|proprietress|operator|svp|evp|avp|customer service|inside sales|outside sales|manager|director|buyer|owner|co-?owner|president|ceo|cfo|coo|vp|chef|founder|partner|coordinator|specialist|representative|executive|head of|merchandiser|principal|gm|supervisor|assistant|officer|associate|consultant|agent|broker|titolare|responsabile|direttore|direttrice|amministratore|socio|agente|proprietari[oa]|presidente|sommelier|chairman|gerente|director|directora|jefe|jefa|encargad[oa]|comprador[a]?|propietari[oa]|duen[oa]|fundador[a]?|representante|directeur|directrice|gerant[e]?|responsable|acheteu(?:r|se)|fondat(?:eur|rice)|pdg|geschaftsfuhrer(?:in)?|geschaeftsfuehrer|inhaber(?:in)?|leiter(?:in)?|einkaufsleiter(?:in)?|einkaufer(?:in)?|verkaufsleiter|vertriebsleiter|prokurist|diretor[a]?|inkoper|eigenaar|bedrijfsleider|referente|kierownik|dyrektor)\b/i;
const LEGAL = /(?:^|[\s,])(inc|llc|l\.l\.c|ltd|corp|corporation|co|company|s\.?r\.?l|s\.?p\.?a|s\.?n\.?c|s\.?a\.?s|gmbh|plc|lp|llp|pllc|s\.?l\.?u?|s\.?a|s\.?a\.? de c\.?v|sarl|s\.?a\.?r\.?l|sas|sasu|eurl|snc|ag|kg|ohg|e\.?k|ug|b\.?v|n\.?v|bvba|lda|ltda|cia|s\.?c|s\.?coop|oy|ab|as|a\/s|aps|sp\.? z o\.?o|s\.?r\.?o|kft|zrt)\.?$/i;
const CO_WORDS = /\b(inc|llc|ltd|corp|corporation|company|foods?|fine foods|market|markets|marketplace|distribut\w*|gourmet|imports?|importers?|importing|group|provisions|deli|delicatessen|restaurants?|ristorante|trattoria|osteria|pizzeria|enoteca|salumeria|macelleria|bistro|caf[eé]|catering|caterers|brokerage|grocers?|grocery|supermarkets?|wholesale|trading|specialty|kitchen|farms?|creamery|enterprises|holdings|hospitality|butcher|shop|sons|figli|brothers|fratelli|bros|cheese shop|hotel|club|bakery|panificio|cucina|eataly|mercato|alimentari|cantina|vineyards?|winery|kitchens|provisions|distribuidora|distribuciones|distribucion|comercial|comercializadora|alimentos|alimentacion|alimentaria|importadora|importaciones|exportaciones|comestibles|supermercados?|mercados?|restaurante|bodegas?|vinos|quesos|quesería|queseria|embutidos|ultramarinos|tienda|panaderia|carniceria|charcuteria|cafeteria|hosteleria|hostelería|grupo|hermanos|hijos|epicerie|traiteur|boucherie|fromagerie|boulangerie|alimentation|vins|caviste|cave|societe|maison|freres|fils|feinkost|lebensmittel|handel|grosshandel|grossmarkt|metzgerei|kaserei|weinhandel|markt|delikatessen|gastronomie|gruppe|mercearia|comercio|importacao|distribuicao|charcutaria|garrafeira|levensmiddelen|groothandel|slagerij|kaashandel|ristorazione|gastronomia|distribuzione|import-export|caseificio|prosciuttificio|pastificio|oleificio|azienda|agricola|consorzio)\b/i;
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|comcast|att|sbcglobal|verizon|protonmail|proton|libero|virgilio|tiscali|alice|tin|fastwebnet|gmx|web|t-online|orange|wanadoo|free|laposte|sfr|telefonica|movistar|terra|sapo|telenet|skynet|ziggo|kpnmail|bluewin|freenet|seznam|wp|o2|onet|interia)$/;
/** Gmail, Yahoo, Outlook and the like: the domain says nothing about the company. */
export const isFreeMail = (domain: string) => FREE_MAIL.test(domain.toLowerCase().split(".")[0] ?? "");
const TLDS = ["com", "net", "org", "us", "co", "biz", "info", "it", "eu", "io", "food", "shop", "store", "kitchen", "restaurant", "wine", "pizza", "uk", "ca", "de", "fr", "es", "ch", "ny", "nyc",
  "pt", "nl", "be", "at", "lu", "ie", "se", "dk", "no", "fi", "pl", "cz", "sk", "hu", "gr", "ro", "hr", "si", "mt", "cy", "ee", "lv", "lt", "cat", "eus", "gal", "mx", "ar", "br", "cl", "pe", "uy", "com.mx", "pro", "bio", "wine"];
const STATE_CODES = new Set(PROVINCES.map((p) => p.code));
const STATE_NAMES = new Map(PROVINCES.map((p) => [p.name.toLowerCase(), p.code]));
const NAME_PARTICLES = new Set(["van", "von", "de", "di", "da", "del", "della", "dello", "dei", "degli", "la", "le", "lo", "mc", "mac", "st", "st.", "o", "dos", "das", "du", "ten", "ter", "bin", "al", "el", "y", "e", "der", "den", "zu", "des", "las", "los"]);
const SECOND_FIRST = new Set(["ann", "anne", "anna", "marie", "maria", "jo", "lou", "beth", "kay", "lee", "lynn", "rose", "grace", "jean", "paul", "luc", "pierre", "michele", "angela", "luisa", "teresa", "grazia", "pia", "rita", "elena", "carlo", "luca", "antonio", "giovanni", "francesco", "giuseppe", "ray", "john", "mae", "ellen", "louise", "claire", "elizabeth", "beth",
  // Spanish, Portuguese, French and German double first names: "José Luis", "María José", "Jean-Pierre" written apart.
  "luis", "jose", "carlos", "manuel", "miguel", "angel", "javier", "ignacio", "alberto", "eduardo", "fernando", "andres", "pablo", "enrique", "ramon", "alejandro", "felipe", "juan", "pedro", "francisco", "emilio", "ana", "carmen", "isabel", "pilar", "dolores", "mercedes", "lucia", "cristina", "victoria", "eugenia", "fernanda", "joao", "paulo", "filipe", "marc", "francois", "jacques", "claude", "louis", "michel", "antoine", "philippe", "henri", "helene", "sophie", "christine", "heinz", "peter", "karl", "josef", "friedrich", "wilhelm", "joachim"]);
const CREDENTIALS = /,?\s+\b(mba|cpa|phd|ph\.?d\.?|md|m\.d\.|esq|jr|sr|ii|iii|iv|cscp|cpsm|cec|cmc|csw|cs|rd|ms|ma|bsc|msc|pmp|cfa|ccp|cdm|fmp|cwe|dott|dr|ing|avv|rag|geom|arch|lic|lcda|lcdo|dipl|mag|ir|drs)\.?$/i;
const PREFIX = /^(mr|mrs|ms|miss|dr|dra|dott|dott\.ssa|ing|avv|sig|sig\.ra|prof|chef|sr|sra|srta|mme|mlle|herr|frau|dipl\.?-ing|lic|lcdo|lcda)\.?\s+/i;

/** Common first names (US, Italian, Spanish, Latin American, French, German, Portuguese, Dutch), without accents.
 * A line starting with one is very likely the person, not the company or the title. */
const FIRST_NAMES = new Set([
  "aaron", "abigail", "adam", "adrian", "adriana", "agustin", "alain", "alan", "albert", "alberto", "alejandra",
  "alejandro", "alessandra", "alessandro", "alex", "alexander", "alexis", "alfonso", "alice", "alvaro", "amanda",
  "amber", "amy", "ana", "andre", "andrea", "andreas", "andres", "andrew", "angela", "anja", "ann", "anna", "anne",
  "anthony", "antoine", "antonella", "antonio", "arnaud", "arthur", "arturo", "ashley", "aurelie", "austin",
  "barbara", "bas", "beatrice", "beatriz", "ben", "benjamin", "benoit", "bernard", "bernd", "betty", "beverly",
  "bill", "billy", "birgit", "bob", "bobby", "bradley", "brandon", "brenda", "brian", "brittany", "bruce", "bruno",
  "bryan", "camilla", "camille", "carl", "carla", "carlo", "carlos", "carmen", "carol", "carolina", "carolyn",
  "catarina", "catherine", "celine", "cesar", "cesare", "charles", "charlotte", "cheryl", "chiara", "chloe", "chris",
  "christian", "christina", "christine", "christophe", "christopher", "claire", "claudia", "claudio", "cristina",
  "cynthia", "dan", "daniel", "daniela", "daniele", "danielle", "dario", "dave", "david", "davide", "deborah",
  "debra", "denise", "dennis", "diana", "diane", "didier", "diego", "dieter", "diogo", "dirk", "dolores", "domenico",
  "donald", "donna", "doris", "dorothy", "douglas", "duarte", "dylan", "eduardo", "edward", "elena", "elisa",
  "elizabeth", "emanuele", "emilie", "emilio", "emily", "emma", "emmanuel", "enrico", "enrique", "eric", "ernesto",
  "esther", "ethan", "eugene", "evelyn", "fabio", "fabrizio", "federica", "federico", "felipe", "felix", "femke",
  "fernanda", "fernando", "filippo", "florian", "frances", "francesca", "francesco", "francisco", "franco",
  "francois", "frank", "frederic", "gabriel", "gabriela", "gabriele", "gabriella", "gary", "george", "gerald",
  "gianni", "giorgia", "giorgio", "giovanni", "giulia", "giuseppe", "gloria", "goncalo", "gonzalo", "grace",
  "gregory", "guillaume", "guillermo", "gunter", "gustavo", "hannah", "hans", "harold", "harry", "heather", "hector",
  "heike", "heinz", "helen", "helene", "helmut", "henk", "henry", "horst", "hugo", "ignacio", "ilaria", "ines",
  "irene", "isabel", "isabella", "isabelle", "ivan", "jack", "jacob", "jacqueline", "jacques", "jaime", "james",
  "jan", "janet", "janice", "jason", "javier", "jean", "jeffrey", "jennifer", "jenny", "jeremy", "jerry", "jesse",
  "jessica", "jim", "joan", "joana", "joao", "joaquin", "joe", "johan", "john", "johnny", "jonas", "jonathan",
  "jordan", "jorg", "jorge", "jose", "joseph", "joshua", "joyce", "juan", "judith", "judy", "julia", "julie",
  "julien", "julio", "jurgen", "justin", "karen", "karin", "karl", "kate", "katherine", "kathleen", "kathryn",
  "katrin", "kayla", "kees", "keith", "kelly", "kenneth", "kevin", "kimberly", "klaus", "kyle", "larry", "laura",
  "lauren", "laurent", "lawrence", "lena", "leonardo", "linda", "lisa", "liz", "logan", "lorena", "lorenzo", "lori",
  "lotte", "louis", "luca", "lucas", "lucia", "luigi", "luis", "luisa", "lukas", "madison", "manon", "manuel",
  "marco", "marcos", "margaret", "margherita", "maria", "mariana", "marie", "marilyn", "mario", "mark", "markus",
  "marta", "martha", "martin", "martina", "mary", "massimo", "mateo", "matt", "matteo", "matthew", "matthias",
  "mattia", "mauricio", "maurizio", "max", "maxime", "maximilian", "megan", "melissa", "michael", "michel",
  "michele", "michelle", "miguel", "mike", "monica", "monika", "montserrat", "nancy", "natalia", "natalie",
  "nathalie", "nathan", "niccolo", "nicholas", "nick", "nicola", "nicolas", "nicole", "nina", "noah", "nuno",
  "nuria", "olivia", "olivier", "oscar", "pablo", "pamela", "paola", "paolo", "patricia", "patrick", "patrizia",
  "paul", "paula", "paulo", "pedro", "peter", "petra", "philip", "philippe", "piero", "pierre", "pieter", "pietro",
  "pilar", "rachel", "rafael", "raffaele", "ralf", "ralph", "ramon", "randy", "raquel", "raul", "raymond", "rebecca",
  "ricardo", "riccardo", "richard", "rita", "robert", "roberta", "roberto", "rocio", "rodrigo", "roger", "ronald",
  "rosa", "roy", "ruben", "rui", "russell", "ruth", "ryan", "sabine", "salvatore", "sam", "samantha", "samuel",
  "sandra", "sandrine", "sanne", "santiago", "sara", "sarah", "scott", "sean", "sebastian", "sebastien", "serena",
  "sergio", "sharon", "shirley", "silvia", "simona", "simone", "sofia", "sophia", "sophie", "stefan", "stefano",
  "stephane", "stephanie", "stephen", "steve", "steven", "sue", "susan", "susana", "susanne", "sven", "sylvie",
  "teresa", "terry", "theresa", "thierry", "thijs", "thomas", "tiago", "timothy", "tobias", "tom", "tomas",
  "tommaso", "tony", "tyler", "ursula", "uwe", "valentina", "valeria", "valerie", "veronica", "veronique", "victor",
  "victoria", "vincent", "vincenzo", "virginia", "vittorio", "walter", "werner", "willem", "william", "willie",
  "wolfgang", "yolanda", "zachary"
]);

/** Words job titles are made of, used to repair the reader's typos ("Vanager", "Sous Chet"). */
const TITLE_VOCAB = ["cheesemonger", "butcher", "proprietor", "operator", "department", "customer", "service", "inside", "logistics", "brand", "pastry", "wine", "grocery", "fresh", "foods", "director", "innovation", "manager", "director", "buyer", "owner", "president", "executive", "operations", "purchasing", "procurement", "specialist", "representative", "coordinator", "merchandising", "merchandiser", "category", "general", "account", "sales", "marketing", "business", "development", "regional", "assistant", "senior", "founder", "partner", "catering", "beverage", "imports", "cuisine", "chef", "sous", "head", "store", "deli", "meat", "seafood", "cheese", "food", "titolare", "responsabile", "acquisti", "direttore", "commerciale", "export", "supervisor", "officer", "culinary", "kitchen", "vice", "key",
  "gerente", "jefe", "compras", "ventas", "encargado", "comprador", "propietario", "fundador", "representante", "ejecutivo", "directora", "directeur", "directrice", "gerant", "acheteur", "achats", "ventes", "fondateur", "einkauf", "einkaufsleiter", "verkauf", "vertrieb", "leiter", "inhaber", "geschaftsfuhrer", "diretor", "vendas", "inkoper", "eigenaar", "referente",
  "compradora", "encargada", "propietaria", "fundadora", "ejecutiva", "jefa", "socia", "socio", "acheteuse", "fondatrice", "leiterin", "inhaberin", "einkauferin", "einkaufsleiterin", "diretora", "gerenta", "commerciale", "comercial", "general", "exportacion", "zona", "cuentas"];
const CONNECT = /^(&|and|of|de|di|e|y|et|und|en|the|for|des|du|del|la|le|da|do|der|-|\/)$/i;

/** Street words across Europe and Latin America, matched without accents ("Calle", "Rue", "Straße", "Rua", "Via"). */
const EU_STREET = /(^|[\s,])(calle|c\/|avda|avenida|av|plaza|pza|paseo|po|camino|carrer|ronda|travesia|carretera|ctra|poligono|pol|urb|urbanizacion|colonia|col|rue|avenue|bd|boulevard|chemin|place|allee|quai|impasse|route|cours|strasse|str|weg|platz|gasse|ring|damm|ufer|chaussee|rua|travessa|largo|praca|estrada|alameda|via|viale|piazza|piazzale|corso|vicolo|strada|localita|loc|frazione|fraz|zona industriale|straat|laan|plein|gracht|kade|ul|ulica)\.?(\s|$)|\p{L}{3,}(strasse|str\.|weg|platz|gasse|allee|ring|damm|straat|laan|plein|gracht)\s*\d/iu;
/** The end of a US street, so "1200 Commerce St" is never read as a European postcode and city. */
const US_STREET_END = /\b(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|pkwy|hwy|suite|ste|floor|fl|ct|court|pl|place|sq)\.?$/i;
/** "[street, ]postcode city [(prov)][, country]": 5 digits (ES FR DE IT MX), 4 digits (BE NL AT CH DK PT), "1000-001", "1012 AB", "D-10115". */
const EU_POSTCODE_CITY = /^(?:(.*?)[,\s]+)?((?:[A-Z]{1,2}-)?\d{5}|\d{4}-\d{3}|\d{4}\s?[A-Z]{2}|\d{4}|\d{2}-\d{3})\s+(\p{L}[\p{L}' .-]{1,40}?)(?:\s*\(\s*[A-Z]{2}\s*\))?\s*$/u;
/** Country web addresses. ".co" and ".us" are left out: Americans use them too. */
const TLD_COUNTRY: Record<string, string> = { it: "ES", es: "ES", fr: "FR", de: "DE", pt: "PT", nl: "NL", be: "BE", at: "AT", ch: "CH", lu: "LU", ie: "IE", uk: "GB", dk: "DK", se: "SE", no: "NO", fi: "FI", pl: "PL", cz: "CZ", gr: "GR", hu: "HU", ro: "RO", hr: "HR", si: "SI", mt: "MT", mx: "MX", ar: "AR", cl: "CL", pe: "PE", uy: "UY", br: "BR", cat: "ES", eus: "ES", gal: "ES" };
/** Big cities of the countries cards come from, without accents, so a card with only a city still gets its country. */
const CITY_COUNTRY: Record<string, string> = Object.fromEntries(([
  ["ES", "madrid barcelona valencia sevilla zaragoza malaga murcia palma bilbao alicante cordoba valladolid vigo gijon granada vitoria coruna elche oviedo pamplona santander toledo salamanca burgos leon cadiz tarragona girona san sebastian donostia"],
  ["IT", "roma milano napoli torino palermo genova bologna firenze bari catania venezia verona messina padova trieste brescia parma modena reggio perugia livorno cagliari rimini salerno bergamo vicenza trento bolzano ancona udine lecce pescara como mantova cremona piacenza siena lucca pisa"],
  ["FR", "paris marseille lyon toulouse nice nantes strasbourg montpellier bordeaux lille rennes reims toulon grenoble dijon angers nimes rungis avignon"],
  ["DE", "berlin hamburg munchen muenchen koln frankfurt stuttgart dusseldorf dortmund essen leipzig bremen dresden hannover nurnberg duisburg bochum wuppertal bielefeld bonn mannheim karlsruhe augsburg wiesbaden"],
  ["PT", "lisboa porto braga coimbra funchal setubal aveiro faro"],
  ["NL", "amsterdam rotterdam utrecht eindhoven groningen tilburg almere breda nijmegen"],
  ["BE", "bruxelles brussel antwerpen anvers gent liege brugge"],
  ["AT", "wien salzburg innsbruck graz linz"],
  ["CH", "zurich geneve genf basel lausanne lugano luzern"],
  ["GB", "london manchester birmingham glasgow edinburgh liverpool leeds bristol"],
  ["IE", "dublin cork galway"],
  ["MX", "cdmx guadalajara monterrey puebla tijuana leon queretaro merida cancun"],
  ["AR", "buenos aires cordoba rosario mendoza"], ["CL", "santiago valparaiso"], ["PE", "lima"], ["CO", "bogota medellin cali barranquilla cartagena"],
  ["DK", "kobenhavn copenhagen aarhus"], ["SE", "stockholm goteborg malmo"], ["PL", "warszawa krakow wroclaw gdansk poznan"], ["GR", "athina athens thessaloniki"],
] as [string, string][]).flatMap(([c, list]) => list.split(" ").map((city) => [city, c])));
// Cities that share a name with a US city (Paris TX, Rome GA, Toledo OH) count only next to a European postcode.
const US_TWIN_CITIES = new Set(["paris", "leon", "valencia", "toledo", "cordoba", "santiago", "roma", "napoli", "verona", "london", "dublin", "cork", "lima", "athens", "berlin", "hamburg", "bremen", "rome", "naples", "florence", "cadiz", "como"]);

/** Country names as cards print them, in their own language or in English. */
const COUNTRY_WORDS: Record<string, string> = {
  "espana": "ES", "spain": "ES", "espagne": "ES", "spanien": "ES", "spagna": "ES",
  "france": "FR", "francia": "FR", "frankreich": "FR", "franca": "FR",
  "deutschland": "DE", "germany": "DE", "alemania": "DE", "allemagne": "DE", "germania": "DE",
  "italia": "IT", "italy": "IT", "italie": "IT", "italien": "IT",
  "portugal": "PT", "portogallo": "PT",
  "nederland": "NL", "netherlands": "NL", "the netherlands": "NL", "holland": "NL", "paises bajos": "NL", "pays-bas": "NL",
  "belgique": "BE", "belgie": "BE", "belgium": "BE", "belgien": "BE", "belgica": "BE",
  "osterreich": "AT", "oesterreich": "AT", "austria": "AT", "autriche": "AT",
  "schweiz": "CH", "suisse": "CH", "svizzera": "CH", "switzerland": "CH", "suiza": "CH",
  "luxembourg": "LU", "luxemburg": "LU", "ireland": "IE", "eire": "IE",
  "united kingdom": "GB", "uk": "GB", "england": "GB", "scotland": "GB", "great britain": "GB", "reino unido": "GB", "regno unito": "GB",
  "danmark": "DK", "denmark": "DK", "sverige": "SE", "sweden": "SE", "norge": "NO", "norway": "NO", "suomi": "FI", "finland": "FI",
  "polska": "PL", "poland": "PL", "ceska republika": "CZ", "czech republic": "CZ", "czechia": "CZ", "magyarorszag": "HU", "hungary": "HU",
  "ellada": "GR", "greece": "GR", "grecia": "GR", "romania": "RO", "hrvatska": "HR", "croatia": "HR", "slovenija": "SI", "slovenia": "SI", "malta": "MT",
  "mexico": "MX", "argentina": "AR", "chile": "CL", "colombia": "CO", "peru": "PE", "uruguay": "UY", "brasil": "BR", "brazil": "BR",
  "usa": "US", "u.s.a": "US", "united states": "US", "estados unidos": "US", "stati uniti": "US", "etats-unis": "US",
};
// Alone on its line, or after a comma, dot or dash ("28013 Madrid, España", "Paris - France").
const COUNTRY_TAIL = new RegExp(`^(.*?)(?:^|\\s*[,·•|–-]\\s*)(${Object.keys(COUNTRY_WORDS).map((k) => k.replace(/[.-]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})\\.?$`, "i");

// --- Small helpers ------------------------------------------------------------

const cap = (w: string) => (w.length <= 1 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase());
const ABBR = /^(LLC|INC|LTD|USA|US|NY|NYC|DC|SL|S\.L\.|SLU|S\.L\.U\.|SA|S\.A\.|SAS|SARL|AG|KG|BV|B\.V\.|NV|N\.V\.|CV|C\.V\.|SRL|SNC|SAPI|II|III|IV|VP|SVP|EVP|CEO|CFO|COO|CTO|CMO|GM|F&B|HR|IT|SRL|SPA|S\.R\.L\.|S\.P\.A\.|&|AVP|R&D|BBQ|NYC)\.?,?$/;
/** "MARCO DI MAGGIO" -> "Marco Di Maggio", "MCDONALD" -> "McDonald", "O'BRIEN" -> "O'Brien". */
function nameCase(w: string): string {
  return w.split("-").map((p) => {
    const c = cap(p);
    if (/^mc[a-z]{2,}/i.test(p)) return "Mc" + cap(p.slice(2));
    if (/^o['’][a-z]/i.test(p)) return "O'" + cap(p.slice(2));
    return c;
  }).join("-");
}
const titleCase = (s: string) => s.split(" ").map((w) => (ABBR.test(w.toUpperCase()) && w.length <= 5 && /^[A-Z&.]+,?$/.test(w) ? w : w.length <= 3 && /^(of|and|di|e|de|la|the|&)$/i.test(w) ? w.toLowerCase() : cap(w))).join(" ").replace(/^./, (c) => c.toUpperCase());
/** Accents off, for matching words: "Teléfono" -> "Telefono", "Geschäftsführer" -> "Geschaftsfuhrer", "ß" -> "ss". */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[łŁ]/g, (c) => (c === "ł" ? "l" : "L")).replace(/[øØ]/g, (c) => (c === "ø" ? "o" : "O"));
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
const isUpper = (s: string) => /[A-Z]/.test(s) && s === s.toUpperCase();

/** Edit distance, capped (returns cap+1 when over). */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** The title word a misread word was meant to be, if any. */
function titleWord(w: string, lenient: boolean): string | null {
  const low = fold(w).toLowerCase().replace(/[^a-z]/g, "");
  if (!low) return null;
  if (TITLE_VOCAB.includes(low)) return low;
  // "Import", "Foods", "Accounts": a plural or singular of a title word is a real word, not a misreading.
  if (TITLE_VOCAB.some((v) => v + "s" === low || low + "s" === v || v + "es" === low)) return low;
  if (low.length < 4 || (low.length < 6 && !lenient)) return null;
  let best: string | null = null, bd = 2;
  for (const v of TITLE_VOCAB) {
    if (Math.abs(v.length - low.length) > 1) continue;
    if (low.length < 6 && v.slice(0, 3) !== low.slice(0, 3)) continue;
    const d = editDistance(low, v, 1);
    if (d < bd) { bd = d; best = v; }
  }
  return bd <= 1 ? best : null;
}

/** Repair typos in a line that reads like a job title. Returns null if it isn't one. */
function repairTitle(l: string): { text: string; fixed: boolean } | null {
  const words = l.split(" ").filter(Boolean);
  const exact = words.filter((w) => TITLE_VOCAB.includes(fold(w).toLowerCase().replace(/[^a-z]/g, ""))).length;
  let fixed = false;
  const outWords = words.map((w) => {
    const low = fold(w).toLowerCase().replace(/[^a-z]/g, "");
    if (!low || TITLE_VOCAB.includes(low) || CONNECT.test(w)) return w;
    const t = titleWord(w, exact > 0);
    if (!t || t === low) return w;
    fixed = true;
    const fixedWord = isUpper(w) ? t.toUpperCase() : /^[A-Z]/.test(w) ? cap(t) : t;
    return fixedWord + (w.match(/[^A-Za-z]*$/)?.[0] ?? "");
  });
  const roleish = outWords.filter((w) => titleWord(w, false) || CONNECT.test(w)).length;
  if (!roleish) return null;
  return { text: outWords.join(" "), fixed };
}

/** Fix a top-level domain the reader garbled: ".corn" -> ".com", ".ys" -> ".us". */
function fixTld(tld: string): string {
  const t = tld.toLowerCase().replace(/0/g, "o").replace(/1/g, "l");
  if (TLDS.includes(t)) return t;
  if (/^(c[o0]rn|c[o0]n|c[o0]m\w|cam|cem|corm|comm|con1|c0m|corri|cor|co\.|c[o0]p|gom|gop|eom|com\w+)$/.test(t)) return "com";
  if (/^(ys|vs|u5|lls|uss)$/.test(t)) return "us";
  if (/^(jt|lt|1t|il|ii|t)$/.test(t)) return "it";
  if (/^(nel|ne1|nef|met|het|neto)$/.test(t)) return "net";
  if (/^(0rg|orq|ong)$/.test(t)) return "org";
  const near = TLDS.filter((x) => x.length >= 2 && editDistance(t, x, 1) <= 1);
  return near.length === 1 ? near[0] : t;
}

/** Digits from a phone-like run, with the reader's letter/digit mix-ups fixed. */
function phoneDigits(s: string): { digits: string; fixed: boolean } {
  const map: Record<string, string> = { o: "0", O: "0", D: "0", Q: "0", l: "1", I: "1", i: "1", "|": "1", S: "5", s: "5", B: "8", Z: "2", z: "2", g: "9", G: "6" };
  let fixed = false;
  const digits = s.replace(/[A-Za-z|]/g, (c) => { if (map[c]) { fixed = true; return map[c]; } return ""; }).replace(/\D/g, "");
  return { digits, fixed };
}

/** Country calling codes of the countries cards come from, longest first. */
const CALLING: [string, string][] = [
  ["351", "PT"], ["352", "LU"], ["353", "IE"], ["354", "IS"], ["356", "MT"], ["357", "CY"], ["358", "FI"], ["359", "BG"], ["370", "LT"], ["371", "LV"], ["372", "EE"], ["385", "HR"], ["386", "SI"], ["420", "CZ"], ["421", "SK"], ["593", "EC"], ["598", "UY"], ["502", "GT"], ["506", "CR"], ["507", "PA"],
  ["30", "GR"], ["31", "NL"], ["32", "BE"], ["33", "FR"], ["34", "ES"], ["36", "HU"], ["39", "IT"], ["40", "RO"], ["41", "CH"], ["43", "AT"], ["44", "GB"], ["45", "DK"], ["46", "SE"], ["47", "NO"], ["48", "PL"], ["49", "DE"],
  ["51", "PE"], ["52", "MX"], ["53", "CU"], ["54", "AR"], ["55", "BR"], ["56", "CL"], ["57", "CO"], ["58", "VE"], ["61", "AU"], ["81", "JP"], ["86", "CN"], ["90", "TR"],
];
/** The country of an international number ("+34 612..." -> "ES"), or "". */
export function phoneCountry(n: string): string {
  const d = n.replace(/^00/, "+");
  if (!d.startsWith("+")) return "";
  const digits = d.replace(/\D/g, "");
  if (digits.startsWith("1")) return "US";
  return CALLING.find(([cc]) => digits.startsWith(cc))?.[1] ?? "";
}

/**
 * Is this number a mobile, judging by the number itself? Most countries keep mobiles in
 * their own ranges: Italy 3xx, Spain 6/7, France 06/07, Germany 015-017, UK 07, Portugal 9,
 * Netherlands 06, Belgium 04, Austria 06, Switzerland 07. True = mobile, false = landline,
 * null = can't tell (US numbers look the same either way).
 */
export function mobileByNumber(n: string): boolean | null {
  const p = n.replace(/[^\d+]/g, "").replace(/^00/, "+");
  const intl = /^\+(\d+)/.exec(p)?.[1];
  const rules: [string, RegExp, RegExp][] = [
    ["39", /^3/, /^0/], ["34", /^[67]/, /^[89]/], ["33", /^[67]/, /^[1-59]/], ["49", /^1[5-7]/, /^[2-9]/],
    ["44", /^7/, /^[123]/], ["351", /^9/, /^2/], ["31", /^6/, /^[1-57-9]/], ["32", /^4/, /^[1-9]/], ["43", /^6/, /^[1-57-9]/], ["41", /^7/, /^[2-6]/],
    ["52", /^1/, /^$/],
  ];
  if (intl) {
    if (intl.startsWith("1")) return null;
    for (const [cc, mob, land] of rules) if (intl.startsWith(cc)) { const rest = intl.slice(cc.length); return mob.test(rest) ? true : land.test(rest) ? false : null; }
    return null;
  }
  // Dialled at home: Italy "333 1234567" / "06 1234567", Spain "612 345 678" / "912 345 678",
  // France, Netherlands, Austria "06...", Germany "0171...", UK "07...".
  if (/^3\d{8,9}$/.test(p)) return true;
  if (/^[67]\d{8}$/.test(p)) return true;
  if (/^[89]\d{8}$/.test(p)) return false;
  if (/^0(6|7)\d{8}$/.test(p) || /^01[5-7]\d{7,9}$/.test(p) || /^07\d{9}$/.test(p)) return true;
  if (/^0[1-9]\d{6,10}$/.test(p)) return false;
  return null;
}

/** A number as printed, tidied: "+34 (0) 612.345.678" -> "+34 612 345 678", "0049 30 123" -> "+49 30 123". */
function tidyPrinted(s: string): string {
  return s.replace(/\(\s*0\s*\)/g, " ").replace(/[().\-/]/g, " ").replace(/\s+/g, " ").trim().replace(/^00\s?(?=[1-9])/, "+").replace(/^\+\s+/, "+");
}

function formatPhone(d: string): string {
  if (d.startsWith("39") && d.length >= 10 && d.length <= 13) return `+39 ${d.slice(2, 5)} ${d.slice(5)}`;
  if (d.length === 11 && d[0] === "1") d = d.slice(1);
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return d;
}

// --- Line clean-up ------------------------------------------------------------

function cleanLine(s: string): string {
  // A label the reader turned into a symbol ("€:1-832-555-5800" for "C:"): keep a stand-in so the number is flagged, not guessed.
  s = s.replace(/^\s*[^\p{L}0-9(+@\s]{1,2}\s?[:;]\s*(?=[+(]?\d)/u, "X: ");
  // A capital I read for a small l at the start of a word: "EIm Street" -> "Elm Street", "AIbany" -> "Albany".
  if (!s.includes("@")) s = s.replace(/\b([A-Z])I([a-z]+)/g, "$1l$2");
  if (s.includes("@")) s = s.replace(/^\s*\|(?=[.a-z])/, "l"); // "|.esposito@" is "l.esposito@"
  return s
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}0-9(+@]+/u, "") // icons and specks before the text
    .replace(/[^\p{L}0-9).]+$/u, "")
    .trim();
}

/** Split lines on separators cards use between items: "a | b", "a • b", "a · b". */
function splitItems(line: string): string[] {
  return line.split(/\s+[|•·¦«»*+]\s+|\s+[«»]$|\s{3,}|\s+[-–]\s+(?=\S+@|\(?\+?\d|www|[A-Z][a-z]+,?\s+[A-Z]{2}\b)/).map(cleanLine).filter(Boolean);
}

/**
 * In two-column cards the reader often leaves a phone label at the end of the line on the left:
 * "Managing Partner ~~ Mob:", "Sales Representative m.", "Deli Buyer (cell)". The number itself
 * is on its own line. Drop the stray label so it never ends up in the title or the name.
 */
const LABEL_WORDS = "cell|cellular|cel|mobile|mob|mo|ofc|off|tel|telephone|phone|ph|office|ofc|direct|fax|main|work|email|e-mail|mail|web|website";
function dropOrphanLabel(l: string): string {
  if ((l.match(/\d/g) ?? []).length >= 7 || l.includes("@")) return l;
  const junk = new RegExp(`\\s*[~=_|«»¦]+\\s*\\(?(?:${LABEL_WORDS}|[a-z])\\)?\\s*[.:;]?\\s*$`, "i");
  const paren = new RegExp(`\\s+\\((?:${LABEL_WORDS}|[a-z])\\)\\s*$`, "i");
  const colon = new RegExp(`\\s+(?:${LABEL_WORDS}|[A-Za-z])\\s*[:;]\\s*$`, "i");
  const word = new RegExp(`\\s+(?:${LABEL_WORDS})\\.\\s*$`, "i");
  const lowerDot = /\s+[a-z]\.\s*$/;
  let out = l.replace(junk, "").replace(paren, "").replace(colon, "").replace(word, "").replace(lowerDot, "");
  // "Store Manager C.": a capital letter and dot after a job title is a label, not an initial.
  if (/\s+[A-Z]\.\s*$/.test(out) && STRONG_ROLE.test(fold(out))) out = out.replace(/\s+[A-Z]\.\s*$/, "");
  return out.trim() || l;
}

// --- Email --------------------------------------------------------------------

const EMAIL = /[A-Z0-9._%+'-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i;

/** Undo the reader's usual damage to an email line. */
function repairEmailLine(l: string): string {
  if (!/@|\(at\)|\[at\]/i.test(l)) return l;
  // "E. anna@x.com", "e: anna@x.com": a label, not part of the address (the dot rule below would glue it on).
  l = l.replace(/(^|\s)[Ee]\s?[.:;]\s+(?=[A-Za-z0-9._%+'-]+\s*@)/, "$1");
  let s = l.replace(/(^|\s)\|(?=[.a-z])/g, "$1l").replace(/(^|\s)([A-Za-z])-(?=[a-z]{2,}[a-z.]*@)/g, (m, sp, c) => `${sp}${c.toLowerCase()}.`);
  s = s.replace(/\s*(?:\(at\)|\[at\])\s*/gi, "@").replace(/\s*@\s*/g, "@");
  // spaces around dots: "rosa. bruno@x .com"
  s = s.replace(/(\S)\s*\.\s+(?=(?!www)[a-z0-9])/gi, (m, a) => `${a}.`).replace(/(\S)\s+\.(?=(?!www)[a-z0-9])/gi, "$1.");
  // "@domain-net" -> "@domain.net"
  s = s.replace(/(@[a-z0-9.-]+)-(com|net|org|us|it|co)\b/gi, "$1.$2");
  // first letter read as a digit: "9iulia@" -> "giulia@"
  s = s.replace(/(^|\s)([0-9])(?=[a-z]{2,}[a-z._-]*@)/g, (m, sp, d) => sp + ({ "9": "g", "0": "o", "1": "l", "5": "s", "6": "b", "8": "b" }[d as "9"] ?? d));
  s = s.replace(/,(?=(com|net|org|us|it|co)\b)/gi, ".");
  // "TIMOTHY,J@" -> "timothy.j@": a dot read as a comma inside the address.
  s = s.replace(/([A-Za-z0-9]),([A-Za-z0-9._%+-]+@)/g, "$1.$2");
  // "@domain, com" -> "@domain.com"
  s = s.replace(/(@[a-z0-9.-]+),\s*(com|net|org|us|it|co|biz|info)\b/gi, "$1.$2");
  // "@domain com" -> "@domain.com"
  s = s.replace(/(@[a-z0-9.-]+)\s+(com|net|org|us|it|co|biz|info)\b/gi, "$1.$2");
  return s;
}

// --- Main ---------------------------------------------------------------------

export function parseCard(raw: string, opts: ParseOptions = {}): CardFields {
  const out: CardFields = { first_name: "", last_name: "", company: "", job_title: "", email: "", phone: "", mobile: "", fax: "", street: "", zip: "", city: "", province: "", website: "", country: "", rest: [], flags: [], reasons: {}, suggest: {} };
  const suggest = (f: CardField, v: string) => { if (v) out.suggest![f] = v; };
  /** Numbers that found no box (a second office line, a home number): kept in the note, never lost. */
  const extraPhones: string[] = [];
  const flag = (f: CardField, why: string) => { if (!out.flags.includes(f)) out.flags.push(f); out.reasons[f] ??= why; };
  const weakSet = new Set((opts.weak ?? []).map(slug).filter((w) => w.length >= 2));
  const isWeak = (s: string) => s.split(/[\s@._-]+/).some((w) => weakSet.has(slug(w)));

  const lines = raw.split(/\r?\n/).flatMap(splitItems).map(repairEmailLine).map(dropOrphanLabel).filter((l) => l.replace(/[^A-Za-z0-9]/g, "").length >= 2);
  const used = new Set<number>();

  // 1. Email -------------------------------------------------------------------
  // The website printed on the card, read early: it settles an email whose domain lost a hyphen or a dot.
  const siteHint = (raw.match(/\bw{3}\s?\.\s?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,6})\b/i)?.[1] ?? "").toLowerCase();
  lines.forEach((l, i) => {
    if (out.email || !siteHint || EMAIL.test(l)) return;
    // "jdelgado@sigma alimentos.com" with www.sigma-alimentos.com on the card.
    const g = /([A-Z0-9._%+'-]+)@([A-Z0-9-]+(?:\s+[A-Z0-9-]+){1,2})\s?\.\s?([A-Z]{2,6})\b/i.exec(l);
    if (!g) return;
    const words = g[2].toLowerCase().split(/\s+/);
    const hit = ["-", "", "."].map((j) => `${words.join(j)}.${fixTld(g[3])}`).find((d) => d === siteHint);
    if (!hit) return;
    lines[i] = l.replace(g[0], `${g[1]}@${hit}`);
    flag("email", "a gap was read inside the email: joined to match the website");
  });
  lines.forEach((l, i) => {
    if (out.email) return;
    const m = l.match(EMAIL);
    if (!m) return;
    let email = m[0].toLowerCase().replace(/^[^a-z0-9]+/, "").replace(/[.,;']+$/, "");
    let joined = "";
    // A word just before the email with no separator is usually an "_" the reader lost:
    // "frank walker@x.com" -> "frank_walker@x.com".
    let before = l.slice(0, m.index).trim().split(" ").pop() ?? "";
    const lineStart = l.slice(0, m.index).trim() === before;
    if ((/^[a-z][a-z.]{1,15}$/.test(before) || (lineStart && /^[A-Z][a-z]{1,15}$/.test(before))) && !/^(e-?mail|mail|email:|e|correo|courriel|m[eé]l|posta|e-?post)$/i.test(before)) {
      before = before.toLowerCase();
      email = `${before}_${email}`;
      joined = before;
      flag("email", "space read inside the email: check the _ or .");
    }
    const [local, domain] = email.split("@");
    const parts = domain.split(".");
    const tld = parts.pop()!;
    const fixedTld = fixTld(tld);
    email = `${local}@${[...parts, fixedTld].join(".")}`;
    if (!TLDS.includes(fixedTld)) flag("email", "unusual ending");
    // ".co" is often ".com" with the last letter lost; only a Colombian card really ends in .co.
    else if (fixedTld === "co" && !/\.co\b(?!m)/i.test(raw.replace(m[0], "")) && !/colombia|\+\s?57/i.test(raw)) { flag("email", "ends in .co: is it .com?"); suggest("email", `${local}@${[...parts, "com"].join(".")}`); }
    out.email = email;
    if (isWeak(m[0])) flag("email", "hard to read");
    const left = l.replace(m[0], "").replace(joined ? new RegExp(`\\b${joined.replace(/\./g, "\\.")}\\s*$`, "i") : /$^/, "").replace(/(^|\s)(e-?mail|email|mail|correo(?:\s+electr[oó]nico)?|courriel|m[eé]l|posta(?:\s+elettronica)?|e-?post|e-?posta|emailadres)\b\s*[:.]?\s*/i, " ").trim();
    if (left.replace(/[^A-Za-z0-9]/g, "").length < 3) used.add(i);
    else lines[i] = left;
  });

  // 2. Website -------------------------------------------------------------------
  const WEB = /\b((?:https?:\/\/)?(?:w{2,4}\s?[.,]\s?)?[a-z0-9-]+?(?:\.[a-z0-9-]+)*(?:\s?\.\s?|,\s?(?=(?:com|net|org|us|ys|it|co)\b)|,(?=\S)|-(?=(?:com|net|org|us|it|co)\b))[a-z]{2,6})\b/i;
  // Lines with "www" first, so "Trading Co. Co." never wins over the real website.
  const webOrder = lines.map((_, i) => i).sort((a, b) => Number(/w{2,4}\s?[.,]/i.test(lines[b])) - Number(/w{2,4}\s?[.,]/i.test(lines[a])));
  webOrder.forEach((i) => {
    // "W. www.x.com", "Web: x.com": the label is not part of the address.
    const l = lines[i].replace(/(^|\s)(?:w|web|website|webseite|sito|sitio|site)\s?[.:;]\s*(?=(?:https?:\/\/|w{2,4}\s?\.)|[a-z0-9-]+\.[a-z]{2,6}\b)/i, "$1");
    if (out.website || used.has(i) || EMAIL.test(l) || l.includes("@")) return;
    if (/\b[A-Za-z]{2}\.?,?\s+\d{5}\b|\d{5}\s*$/.test(l)) return; // an address line, not a website
    const m = l.match(WEB);
    if (!m) return;
    const site = m[1].toLowerCase().replace(/\s/g, "").replace(/,/g, ".").replace(/-(com|net|org|us|it|co)$/, ".$1").replace(/^https?:\/\//, "").replace(/^w{2,4}\./, "www.");
    // A speck read before "www" ("iwww.", "lwww."): it is the www of the site.
    const site2 = site.replace(/^[a-z1|!]?w[vw]?w\.|^[a-z1|!]w{3}\./, (m0) => (/^[a-z1|!]?w{3}\.$/.test(m0) || /^w[vw]w\.$/.test(m0) ? "www." : m0));
    if (site2 !== site) flag("website", "a speck was read before www: check it");
    const bits = site2.split(".");
    const tld = fixTld(bits.pop()!);
    if (!TLDS.includes(tld)) return; // "St. Louis", "Ave. Suite" are not websites
    if (bits.length < 1 || bits[bits.length - 1].length < 3 || /^(www|co|inc|ltd|corp|llc|st|ave|dr|rd|blvd|ste|suite|mr|mrs|ms|dr|jr|sr)$/.test(bits[bits.length - 1])) return;
    // A real website looks like one: www., or a single lowercase word with a dot
    out.website = [...bits, tld].join(".").replace(/^www\./, "www.");
    if (isWeak(m[0])) flag("website", "hard to read");
    if (l.replace(m[0], "").replace(/(^|\s)(web|website|webseite|sito(?:\s+web)?|sitio(?:\s+web)?|site(?:\s+web)?|p[aá]gina(?:\s+web)?|internet|homepage)\b\s*[:.]?\s*/i, " ").replace(/[^A-Za-z0-9]/g, "").length < 3) used.add(i);
    else lines[i] = l.replace(m[0], "").trim();
  });

  // Email domain and website should agree: if they differ by a letter or two, one was misread.
  const emailDomain = out.email.split("@")[1] ?? "";
  const siteDomain = out.website.replace(/^www\./, "");
  if (emailDomain && siteDomain && emailDomain !== siteDomain) {
    const d = editDistance(emailDomain, siteDomain, 3);
    if (d <= 2) {
      // Keep the spelling that is not built from unsure words; otherwise ask.
      const ew = isWeak(emailDomain), sw = isWeak(siteDomain);
      if (ew && !sw) out.email = `${out.email.split("@")[0]}@${siteDomain}`;
      else if (sw && !ew) out.website = out.website.replace(siteDomain, emailDomain);
      else {
        // Prefer the one whose name part is closer to a line on the card (the company name).
        const words = lines.map(slug);
        const near = (dom: string) => Math.min(...words.map((w) => (w.length > 3 ? editDistance(dom.split(".")[0], w, 4) : 9)));
        const ne = near(emailDomain), ns = near(siteDomain);
        if (ns < ne) out.email = `${out.email.split("@")[0]}@${siteDomain}`;
        else if (ne < ns) out.website = out.website.replace(siteDomain, emailDomain);
        else { flag("email", "email and website spelled differently"); flag("website", "email and website spelled differently"); }
      }
    }
  }

  // 3. Phones --------------------------------------------------------------------
  type Phone = { n: string; kind: "mobile" | "office" | "fax" | "?"; fixed: boolean; weak: boolean; odd?: boolean; garbled?: boolean };
  const phones: Phone[] = [];
  // Labels in English, Italian, Spanish, French, German, Portuguese and Dutch, matched without accents:
  // "Tel", "Teléfono", "Tlf", "Móvil", "Celular", "Portable", "Handy", "Telemóvel", "GSM", "Telefax"...
  const LABEL = /(?:^|\s|\b)(telefax|tel\.?\s*\/\s*fax|cell(?:ulare|ular)?|cel(?:ular)?|mobile?|mobiel|mobilni|mob|movil|portable|port|handy|natel|gsm|telemovel|telem|tlm|whats\s?app|wa|mo|tel(?:efono|ephone|efon|efone|f|ef)?|tlf|tfno|tfn|tf|fono|fon|phone|ph|office|ufficio|uff|oficina|bureau|buro|buero|direct[oa]?|direkt|diretto|dir|main|work|ofc|offc|off|home|fijo|fisso|centralino|centralita|zentrale|standard|t|p|o|w|d|m|c|fax|f)[\s.:;)\-]*$/i;
  const MOBILE = /^(cell|cellulare|cellular|cel|celular|mobile|mo|mobil|mobiel|mobilni|mob|movil|portable|port|handy|natel|gsm|telemovel|telem|tlm|whats\s?app|wa|m|c)$/;
  const FAX = /^(fax|telefax|f)$/;
  // A card from Europe or Latin America: a 10-digit number printed "333 1234567" is an Italian mobile, not a US number.
  const euTld = /\.(it|es|fr|de|pt|nl|be|at|ch|lu|ie|se|dk|no|fi|pl|cz|gr|eu|mx|ar|cl|co|pe|br)$/.test(out.email.split("@")[1] ?? "") || /\.(it|es|fr|de|pt|nl|be|at|ch|eu|mx|ar)$/.test(out.website);
  const foldedRaw = fold(raw);
  // A US address ("Miami, FL 33131") settles it: a US card, even with a ".co" email.
  const usAddress = raw.split(/\r?\n/).some((l) => { const m = /,?\s+([A-Z]{2})\.?,?\s+\d{5}(?:-\d{4})?\s*$/.exec(l.trim()); return !!m && STATE_CODES.has(m[1]); });
  const euContext = !usAddress && euTld || /(^|[^\d])(\+|00)\s?\(?(?!1)\d{2}/.test(raw) || /\b(p\.?\s?iva|nif|cif|siret|tva|ust-?id|btw|nipc)\b/i.test(foldedRaw) || raw.split(/\r?\n/).some((l) => EU_POSTCODE_CITY.test(l) && EU_STREET.test(fold(l)));
  const usStyle = (p: string) => /^(\+?1[\s.-]?)?(\(\d{3}\)\s?|\d{3}[\s.\-/])\d{3}[\s.-]\d{4}$/.test(p) || /^\+?1?\d{10}$/.test(p.replace(/\s/g, "")) && !euContext;
  lines.forEach((l0, i) => {
    if (used.has(i)) return;
    // "(+34) 612 345 678" and "+49 (0)30 1234567": the trunk "(0)" is not dialled from abroad.
    // Two numbers split by " / " or " | " are read one at a time.
    // "O. 212/555-9283" read as "0. 212/555-9283": the office label, not a digit.
    const l = l0.replace(/(^|[\s|•·])[0O]\s?[.:;]\s*(?=(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-/]?\d{3}[\s.\-]\d{4}\b)/g, "$1O: ").replace(/\(\s*\+\s*(\d{1,3})\s*\)/g, "+$1").replace(/\(\s*0\s*\)\s*/g, "").replace(/(\d)\s+[/|]\s+(?=\+?\(?\d)/g, "$1 ; ");
    // A phone run: digits plus the letters the reader confuses with digits.
    const RUN = /(?:\+\s?|\b00\s?)?\(?\d[0-9OoDQlISBZ|\s().\-/]{6,22}[0-9OoDQlISBZ]/g;
    let m: RegExpExecArray | null;
    let found = false;
    let leftover = l;
    // Where the last number's own label ended: "(816)555-1498 office 281 555 8021 (mobile)" —
    // "office" belongs to the first number, so the second number's label is only "(mobile)".
    let lastEnd = 0;
    const postStyle = /\d\s*\(\s*(?:cell|mobile|office|fax|direct|main|work|[omfcd])\s*\)/i.test(l0);
    while ((m = RUN.exec(l))) {
      // A run can swallow the next number's label ("0142  O: 713..."): stop once it has a full number.
      let take = m[0];
      {
        let n = 0, cut = take.length;
        const intl = /^(\+\s?|00\s?)(?!1)\d/.test(take);
        const all = phoneDigits(take).digits;
        const lead1 = take.trimStart().startsWith("+1") || /^1[\s.-]/.test(take.trimStart()) || (all.length === 11 && all[0] === "1");
        const lead41 = /^4\s?1/.test(take.trimStart()) && all.length === 12; // "+1" read as "41"
        const domestic0 = /^0[1-9]/.test(take.trimStart()); // a European number dialled at home: "06 1234 5678"
        for (let k = 0; k < take.length; k++) {
          if (/[0-9OoDQlISBZ|]/.test(take[k])) n++;
          const full = intl ? 15 : lead41 ? 12 : lead1 ? 11 : domestic0 ? 12 : 10;
          if (n === full) { cut = k + 1; break; }
        }
        if (cut < take.length) { take = take.slice(0, cut); RUN.lastIndex = m.index + cut; }
      }
      take = take.replace(/[\s().\-/]+$/, "");
      m = Object.assign([take], { index: m.index, input: l }) as unknown as RegExpExecArray;
      const pd = phoneDigits(m[0]);
      const fixed = pd.fixed;
      const printed = m[0].trim();
      const hasPlus = /^(\+|00)/.test(printed);
      const digits = !hasPlus && pd.digits.length === 12 && pd.digits.startsWith("41") ? pd.digits.slice(1) : pd.digits;
      const realDigits = (m[0].match(/\d/g) ?? []).length;
      if (realDigits < 7) continue;
      // Zip codes, street numbers and tax ids are not phones
      if (/^\d{5}(-\d{4})?$/.test(printed)) continue;
      const head = l.slice(Math.min(lastEnd, m.index), m.index);
      const fh = fold(head);
      if (/\b(p\.?\s?iva|iva|vat|nif|cif|siret|siren|tva|ust|ust-?id|steuer|codice|c\.?f|cod\.? fisc|rfc|cuit|ruc|nipc|btw|kvk|iban|n\.?\s?reg|reg)\b[.:\s#-]*$/i.test(fh)) continue;
      // "Mobile Phone:", "Cell Phone", "Office Tel." are one label: the first word says which line it is.
      const fh2 = fh.replace(/\b(cell(?:ular)?|mobile?|office|work|direct|main)\s+(phone|line|tel(?:ephone)?|no|number|#)\b/gi, "$1");
      // The label after the number: "212-555-0134 (office)", "917.555.2211 cell", "(m)".
      const tail = fold(l.slice(m.index + m[0].length));
      const extM = /^\s*(?:,\s*)?(?:ext(?:ension)?\.?|x|#)\s*[:.]?\s*(\d{1,5})\b/i.exec(tail);
      const tailAfterExt = extM ? tail.slice(extM[0].length) : tail;
      const post = /^\s*(?:\(\s*(cell(?:ular)?|cel|mobile|mob|m|c|office|off|ofc|o|0|direct|dir|d|main|work|w|tel|phone|ph|p|t|fax|f|home|h)\s*\)|[-–]?\s*(cell(?:ular)?|mobile|office|direct|main|work|fax)\b(?!\s*[.:;]?\s*[+(]?\d))/i.exec(tailAfterExt)
        // A line that puts labels after its numbers ("... (mobile) ... (fax)"): a bare word between two numbers belongs to the one before.
        ?? (postStyle ? /^\s*(cell(?:ular)?|mobile|office|direct|main|work|fax)\b/i.exec(tailAfterExt) : null);
      const postLab = (post?.[1] ?? post?.[2] ?? "").toLowerCase().replace(/^0$/, "o");
      const headLab = fh2.match(LABEL)?.[1]?.toLowerCase().replace(/\s+/g, "") ?? "";
      const lab = headLab || postLab;
      lastEnd = m.index + m[0].length + (extM?.[0].length ?? 0) + (post?.[0].length ?? 0);
      if (post) { RUN.lastIndex = Math.max(RUN.lastIndex, m.index + m[0].length + (extM?.[0].length ?? 0) + post[0].length); }
      const plusOther = hasPlus && !/^(\+|00)\s?1/.test(printed);
      const us = !plusOther && (digits.length === 10 && /^[2-9]/.test(digits) || (digits.length === 11 && digits[0] === "1")) && (!euContext || usStyle(printed) || /^(\+|00)\s?1/.test(printed));
      // A number with its country code (+34, 0049...), or a labelled European number dialled at home ("Tel. 06 1234 5678", "Tlf: 912 345 678").
      const intlOk = plusOther && digits.length >= 8 && digits.length <= 15;
      const homeOk = !plusOther && !us && digits.length >= 8 && digits.length <= 12 && (lab !== "" || /\d[\s.\-]\d+[\s.\-]\d/.test(printed)) && (/^0[1-9]/.test(digits) || (digits.length === 9 && /^[6-9]/.test(digits)) || (euContext && digits.length === 10 && /^3/.test(digits)));
      // A number with a phone label ("Cel. 81 1234 5678") in a format we don't know: keep it
      // as printed, but ask the rep to check it (country code, missing digit) instead of dropping it.
      const labelledOdd = !(us || intlOk || homeOk) && lab !== "" && !/^[tpowdc]$/.test(lab) && digits.length >= 8 && digits.length <= 13;
      if (!(us || intlOk || homeOk || labelledOdd)) continue;
      const kind: Phone["kind"] = MOBILE.test(lab) ? "mobile" : FAX.test(lab) ? "fax" : lab ? "office" : "?";
      const n = (us ? formatPhone(digits) : plusOther && digits.startsWith("39") ? formatPhone(digits) : tidyPrinted(printed)) + (extM ? ` ext. ${extM[1]}` : "");
      // Something label-like the reader garbled ("¢:", "fi"): the number is right, but is it the mobile or the office?
      const kindOf = (x: string) => (MOBILE.test(x) ? "m" : FAX.test(x) ? "f" : "o");
      const garbled = (!lab && /(^|\s)[^\s\d+(]{1,2}\s?[:.]?\s*$/.test(head) && !/^\s*$/.test(head)) || (!!headLab && !!postLab && kindOf(headLab) !== kindOf(postLab));
      phones.push({ n, kind, fixed, weak: isWeak(m[0]), odd: labelledOdd, garbled });
      leftover = leftover.replace(m[0], " ");
      found = true;
    }
    if (found) {
      const rest = fold(leftover).replace(/\b(telefax|cell(?:ulare|ular)?|celular|mobile?|mobiel|mob|movil|portable|handy|gsm|telemovel|whats\s?app|cel|tel(?:efono|ephone|efon|efone|f)?|tlf|tfno|fono|phone|office|ufficio|oficina|bureau|buro|direct[oa]?|direkt|diretto|main|work|fijo|fisso|centralino|centralita|zentrale|standard|fax|ext|extension|ofc|offc|off|mo|home|ph|cellular|x|h|t|p|o|w|d|m|c|f)\b\s*[.:;)\-]?/gi, "").replace(/[^A-Za-z@]/g, "");
      if (rest.length < 3) used.add(i);
      // What's left beside the number: drop the number's own label ("Store Manager C", "Angela Colombo Telephone").
      else lines[i] = leftover.replace(/\s+/g, " ").trim().replace(new RegExp(`\\s*[~=_|«»¦¢©]*\\s*\\(?\\b(?:${LABEL_WORDS}|tel|t|p|o|d|m|c|f|w)\\b\\)?\\s*[.:;]?\\s*$`, "i"), "").replace(/\s*[~=_|«»¦¢©]+\s*$/, "").trim();
    }
  });
  const uniq = phones.filter((p, k) => phones.findIndex((q) => q.n === p.n) === k);
  const mobile = uniq.find((p) => p.kind === "mobile");
  const office = uniq.find((p) => p.kind === "office");
  const unknown = uniq.filter((p) => p.kind === "?");
  const fax = uniq.find((p) => p.kind === "fax");
  if (mobile) out.mobile = mobile.n;
  if (office) out.phone = office.n;
  if (fax) out.fax = fax.n;
  // Unlabelled European numbers: the number itself says whether it is a mobile.
  for (const u of [...unknown]) {
    // A US number says nothing about being a mobile ("(305) 555-2301" is not an Italian 3xx mobile).
    if (!euContext && /^\(\d{3}\) \d{3}-\d{4}/.test(u.n)) continue;
    const mob = mobileByNumber(u.n);
    if (mob === true && !out.mobile) { out.mobile = u.n; unknown.splice(unknown.indexOf(u), 1); }
    else if (mob === false && !out.phone) { out.phone = u.n; unknown.splice(unknown.indexOf(u), 1); }
  }
  for (const u of unknown) {
    if (!out.mobile && !out.phone) out.phone = u.n;
    else if (!out.phone) out.phone = u.n;
    else if (!out.mobile) { out.mobile = u.n; flag("mobile", "two numbers without a label: which is the mobile?"); }
  }
  if (unknown.length >= 2 && !mobile && !out.mobile) flag("phone", "two numbers without a label: which is the mobile?");
  for (const p of uniq) if (![out.phone, out.mobile, out.fax].includes(p.n)) extraPhones.push(`${p.kind === "mobile" ? "Mobile" : "Tel"} ${p.n}`);
  for (const p of uniq) {
    const f: CardField = p.n === out.mobile ? "mobile" : "phone";
    if (p.n !== out.mobile && p.n !== out.phone) continue;
    if (p.odd) flag(f, "number without a country code we know: check it");
    else if (p.garbled) flag(f, "the label next to this number is unclear: mobile or office?");
    // A US card with a number that doesn't come out as a US number ("0 1 415 555 14"): something was misread.
    else if (!euContext && !p.n.startsWith("+") && !/^\(\d{3}\) \d{3}-\d{4}( ext\. \d+)?$/.test(p.n)) flag(f, "the number doesn't look complete: check it");
    else if (p.fixed) flag(f, "letters read as digits: check the number");
    else if (p.weak) flag(f, "hard to read");
  }

  // 4. Address -------------------------------------------------------------------
  // "City, ST 12345": the reader may lower-case the state, damage the zip
  // ("7528p", "921 54") or the zip may be missing.
  const STATE_ZIP = /^(.*?)(,\s*|\s+)([A-Za-z]{2})\.?,?(?:\s+[©@®°]?([0-9OoIlSp\]\)]{4,6}|\d{3}\s\d{2})(?:-\d{4})?)?[^A-Za-z0-9]*$/;
  lines.forEach((l, i) => {
    if (out.province || used.has(i)) return;
    const m = l.match(STATE_ZIP);
    const st = m?.[3]?.toUpperCase() ?? "";
    // Without a zip, only trust an upper-case state after a comma ("Atlanta, GA").
    const trusted = m && STATE_CODES.has(st) && m[1].trim() && (m[4] ? m[3] === st || m[2].includes(",") : m[3] === st && m[2].includes(","));
    if (m && trusted) {
      out.province = st;
      out.zip = m[4] ? phoneDigits(m[4]).digits : "";
      if (m[4] && out.zip.length !== 5) out.zip = "";
      const pieces = m[1].split(/,|\s[-·•|+«*]\s/).map((s) => s.trim()).filter(Boolean);
      let city = pieces.pop() ?? "";
      if (/^\d/.test(city) || /\b(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|pkwy|hwy|suite|ste|floor|fl)\b\.?$/i.test(city)) {
        // "123 Main St Brooklyn": the words after the street type
        const after = city.replace(/^.*\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|pkwy|parkway|hwy|highway|pl|place|ct|court|sq|square)\b\.?\s*/i, "");
        city = after !== city ? after : "";
      }
      if (pieces.length) out.street = pieces.join(", ");
      out.city = titleCase(city.replace(/^(suite|ste|unit|#)\s*\w+\s*/i, "").trim());
      // "Distribution Way e Boston": a dot between street and city read as a letter.
      if (/^[A-Za-z]\s+\S/.test(out.city) && !/^[NSEW]\s/.test(city)) { flag("city", "a stray letter before the city"); suggest("city", out.city.replace(/^\S\s+/, "")); }
      else if (/^[a-z]\s+\S/.test(city)) { flag("city", "a stray letter before the city"); suggest("city", out.city.replace(/^\S\s+/, "")); }
      if (!out.city) flag("city", "no city found next to the state");
      if (isWeak(m[0])) { flag("city", "hard to read"); }
      used.add(i);
      if (!out.street && i > 0 && !used.has(i - 1) && /^\d+\s+\S/.test(lines[i - 1])) { out.street = lines[i - 1]; used.add(i - 1); }
      return;
    }
    const n = l.toLowerCase().match(/^(.*?),\s*([a-z ]+?)\.?\s*(\d{5})?$/);
    if (n && STATE_NAMES.has(n[2].trim())) {
      out.province = STATE_NAMES.get(n[2].trim())!;
      out.city = titleCase(n[1].split(/,|\s[-·•]\s/).pop()!.trim());
      if (n[3]) out.zip = n[3];
      used.add(i);
    }
  });
  // Country: a line (or the end of one) naming a country outside the US: "España", "28013 Madrid, Spain".
  lines.forEach((l, i) => {
    if (used.has(i) || out.country) return;
    const m = fold(l).match(COUNTRY_TAIL);
    if (!m) return;
    const code = COUNTRY_WORDS[m[2].toLowerCase().replace(/\s+/g, " ")];
    if (!code) return;
    out.country = code;
    const left = l.slice(0, m.index! + m[1].length).replace(/[\s,·•|-]+$/, "").trim();
    if (left.replace(/[^\p{L}0-9]/gu, "").length < 2) used.add(i);
    else lines[i] = left;
  });
  if (!out.country) {
    // No country written: the office line's country code tells it ("+34 91 ..." -> Spain).
    const c = phoneCountry(out.phone) || phoneCountry(out.mobile);
    if (c && c !== "PE") out.country = c;
  }

  // European addresses: the postcode comes before the city ("Calle Mayor 23, 28013 Madrid",
  // "75008 Paris", "10115 Berlin", "1000-001 Lisboa", "1012 AB Amsterdam", "00187 Roma (RM)").
  if (!out.province) {
    lines.forEach((l, i) => {
      if (used.has(i) || out.city) return;
      const m = l.match(EU_POSTCODE_CITY);
      if (!m) return;
      const before = (m[1] ?? "").replace(/[\s,·•|-]+$/, "").trim();
      const city = m[3].replace(/[\s,.-]+$/, "").trim();
      if (US_STREET_END.test(city) || city.split(" ").length > 4 || /\d/.test(city)) return;
      // A 4-digit code ("1200 Commerce St") needs more proof: a European street word or a known country.
      const proof = !!out.country || EU_STREET.test(fold(before)) || EU_STREET.test(fold(i > 0 ? lines[i - 1] : "")) || (!before && /^\d{5}$/.test(m[2]));
      if (!proof) return;
      out.zip = m[2];
      out.city = city.split(" ").map((w) => (w === w.toUpperCase() && w.length > 2 ? cap(w) : w)).join(" ");
      if (before) out.street = before;
      used.add(i);
      if (!out.street && i > 0 && !used.has(i - 1) && (EU_STREET.test(fold(lines[i - 1])) || /\d/.test(lines[i - 1]) && /\p{L}{3,}/u.test(lines[i - 1]))) { out.street = lines[i - 1]; used.add(i - 1); }
      if (isWeak(m[0])) flag("city", "hard to read");
    });
  }

  // Still no country: a well-known city ("Madrid", "München", "Lyon") or a country web address
  // (.es, .it, .de...) tells it. A US state on the card always means the US.
  if (!out.country && out.city) {
    const key = fold(out.city).toLowerCase();
    if (!US_TWIN_CITIES.has(key) || (out.zip && !out.province)) out.country = CITY_COUNTRY[key] ?? "";
  }
  if (!out.country) {
    for (const l of lines) {
      const w = fold(l).toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).find((x) => CITY_COUNTRY[x] && x.length >= 4 && !US_TWIN_CITIES.has(x));
      if (w && !out.province) { out.country = CITY_COUNTRY[w]; if (!out.city && EU_POSTCODE_CITY.test(l)) out.city = cap(w); break; }
    }
  }
  if (!out.country) {
    const tld = (out.email.split("@")[1] ?? out.website).split(".").pop() ?? "";
    const host = out.email.split("@")[1] ?? out.website;
    out.country = /\.com\.mx$/.test(host) ? "MX" : /\.co\.uk$/.test(host) ? "GB" : TLD_COUNTRY[tld] ?? "";
    if (!out.country && out.website) out.country = TLD_COUNTRY[out.website.split(".").pop() ?? ""] ?? "";
  }
  if (out.province || out.country === "PE") out.country = "";

  // Street lines on their own
  lines.forEach((l, i) => {
    if (used.has(i)) return;
    if (/^\d+[a-z]?\s+(\w+\s+){0,4}(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|pkwy|parkway|hwy|highway|pl|place|ct|court|sq|square|plaza|terrace|ter|via|piazza|corso|viale)\b\.?/i.test(l) || /^(suite|ste|unit|p\.?o\.? box)\b/i.test(l) || /^(via|viale|piazza|corso)\s+\w+/i.test(l) || (EU_STREET.test(fold(l)) && /\d/.test(l) && !/@/.test(l))) {
      out.street = out.street ? `${out.street}, ${l}` : l;
      used.add(i);
    }
  });

  // 5. Logo initials ("BBC", "C&C") and specks are not names or companies.
  lines.forEach((l, i) => {
    if (used.has(i)) return;
    if ((/^[A-Z&]{1,4}$/.test(l.replace(/\s/g, "")) && !/^(CEO|CFO|COO|CTO|CMO|CIO|VP|SVP|EVP|GM|AVP)$/.test(l.trim()) && !CO_WORDS.test(fold(l)) && !LEGAL.test(fold(l))) || l.replace(/[^A-Za-z]/g, "").length < 2) used.add(i);
    // "BBC Store Manager": strip leading logo initials stuck to a title
    else if (/^[A-Z&]{2,4}\s+[A-Z][a-z]/.test(l) && !/^(CEO|CFO|COO|CTO|CMO|CIO|VP|SVP|EVP|AVP|GM|HR|IT|R&D|F&B)\s/.test(l) && STRONG_ROLE.test(fold(l))) lines[i] = l.replace(/^[A-Z&]{2,4}\s+/, "");
  });

  // 6. Name, title and company: score every remaining line for each role --------
  const local = out.email.split("@")[0] ?? "";
  const localSlug = local.replace(/[^a-z]/g, "");
  const domainWord = (emailDomain && !FREE_MAIL.test(emailDomain.split(".")[0]) ? emailDomain : siteDomain).split(".")[0] ?? "";

  const nameish = (l: string): string | null => {
    let s = l.replace(PREFIX, "");
    const toks = s.split(" ");
    while (toks.length > 2 && toks[0].replace(/[^A-Za-z]/g, "").length <= 1) toks.shift();
    s = toks.join(" ");
    let prev = "";
    while (prev !== s) { prev = s; s = s.replace(CREDENTIALS, ""); }
    s = s.replace(/,$/, "").trim();
    const words = s.split(" ").filter(Boolean);
    const core = words.filter((w) => !/^[A-Za-z]\.$/.test(w));
    if (words.length < 2 || core.length > (core.some((w) => NAME_PARTICLES.has(w.toLowerCase())) ? 5 : 4)) return null;
    if (/\d|@|www\.|\.com|[&/]/i.test(s)) return null;
    if (!words.every((w) => /^[\p{L}'-]+\.?$/u.test(w))) return null;
    if (words.filter((w) => w.replace(/\.$/, "").length > 1).length < 2) return null;
    return s;
  };

  interface Cand { i: number; text: string; name: number; title: number; company: number; titleText: string; titleFixed: boolean }
  const cands: Cand[] = [];
  lines.forEach((l, i) => {
    if (used.has(i)) return;
    const s = slug(l);
    const rt = repairTitle(l);
    const tl = rt?.fixed ? rt.text : l;
    const roleHits = (fold(tl).match(ROLE) ?? []).length;
    const strong = STRONG_ROLE.test(fold(tl));
    const legal = LEGAL.test(fold(l));
    const coWord = CO_WORDS.test(fold(l));
    // The line's initials start the web domain: "Bella Vista" and "bvfoods.com", "Gulf Coast Gourmet" and "gcg.com".
    const inits = l.split(/\s+/).filter((w) => /^\p{L}/u.test(w) && !/^(&|and|of|the|e|y|di|de)$/i.test(w)).map((w) => slug(w)[0] ?? "").join("");
    const domHit = domainWord.length >= 4 && (s.includes(domainWord) || domainWord.includes(s.slice(0, Math.max(5, Math.min(s.length, 8)))) || editDistance(s, domainWord, 3) <= 3)
      || (inits.length >= 2 && inits.length <= 4 && domainWord.length >= 2 && domainWord.startsWith(inits) && (domainWord.length === inits.length || /^(foods?|group|imports?|inc|co|corp|llc|market|usa|us|nyc|deli|wine|wines|gourmet|trading)$/.test(domainWord.slice(inits.length))));
    const nm = nameish(l);
    const nmWords = nm ? nm.toLowerCase().split(" ").map(slug).filter((w) => w.length > 1) : [];
    // Context: a line that starts with a known first name is the person ("Marco Ruiz", "Jürgen Größmann").
    const knownFirst = !!nm && FIRST_NAMES.has(fold(nm.split(" ")[0]).toLowerCase().replace(/[^a-z]/g, ""));
    const emailHit = nm && localSlug ? nmWords.filter((w) => w.length >= 3 && (localSlug.includes(w) || (w.length >= 4 && editDistance(w, localSlug.slice(0, w.length), 1) <= 1))).length : 0;
    cands.push({
      i, text: l, titleText: tl, titleFixed: !!rt?.fixed,
      name: !nm ? -99 : 10 + (knownFirst ? 6 : 0) + emailHit * 12 - (strong ? 15 : 0) - roleHits * 3 - (legal ? 15 : 0) - (coWord ? 12 : 0) - (domHit && !emailHit ? 8 : 0) - i * 0.3,
      title: (strong ? 12 : 0) + roleHits * 3 - (legal ? 15 : 0) - (domHit ? 10 : 0) - (coWord && !strong ? 4 : 0) - (emailHit ? 20 : 0) + (l.split(" ").length <= 8 ? 0 : -10),
      company: (legal ? 14 : 0) + (coWord ? 6 : 0) + (domHit ? 14 : 0) + (isUpper(l) && l.length > 4 ? 2 : 0) - (strong ? 10 : 0) - (emailHit ? 25 : 0) - (nm && !coWord && !legal && !domHit ? 6 : 0) - (knownFirst && !legal && !domHit ? 6 : 0),
    });
  });

  /** A line made only of company words: "GROUP CO.", "Wholesale Foods Ltd.", "INC.". */
  function isCoTail(l: string): boolean {
    const words = l.split(" ").filter(Boolean);
    if (!words.length || words.length > 4) return false;
    const coish = (w: string) => CO_WORDS.test(fold(w)) || LEGAL.test(fold(w)) || /^(&|and|of|e|the)$/i.test(w);
    return words.some(coish) && words.every((w) => coish(w) || w.replace(/[^a-z]/gi, "").length <= 2);
  }
  /**
   * Company names wrap onto two or three lines, and in two-column cards other
   * lines get read in between: "BAYOU SPECIALTY" ... "FOODS CO.", or "Hudson
   * Valley" ... "Wholesale Foods Ltd.". Join the pieces that look like it.
   */
  function joinCompany(at: number): string {
    const free = (k: number) => k >= 0 && k < lines.length && !used.has(k);
    const style = (l: string) => isUpper(l.split(" ").filter((w) => w.replace(/[^A-Za-z]/g, "").length >= 3).join(" ") || l);
    const parts = [{ k: at, t: lines[at] }];
    used.add(at);
    // forward: up to two tail lines among the next three unused lines
    for (let k = at + 1, seen = 0; k < lines.length && seen < 3; k++) {
      if (!free(k)) continue;
      seen++;
      if (isCoTail(lines[k]) && (style(lines[k]) === style(lines[at]) || LEGAL.test(fold(lines[k])))) { parts.push({ k, t: lines[k] }); used.add(k); }
      else break;
    }
    // backward: when the anchor is only tail words, the distinctive part is just before it
    if (isCoTail(lines[at])) {
      const dom = domainWord;
      for (let k = at - 1, seen = 0; k >= 0 && seen < 3; k--) {
        if (!free(k)) continue;
        seen++;
        const l = lines[k];
        if (l.split(" ").length > 4 || STRONG_ROLE.test(fold(l)) || /\d|@/.test(l)) continue;
        const sl = slug(l);
        const head = sl.slice(0, Math.min(sl.length, 6));
        const fits = dom ? sl.length >= 3 && (dom.includes(head) || editDistance(dom.slice(0, head.length), head, 1) <= 1) : style(l) === style(lines[at]);
        if (!fits) break;
        parts.unshift({ k, t: l }); used.add(k);
        if (!isCoTail(l) && !dom) break;
      }
    }
    const co = parts.map((p) => p.t).join(" ").replace(/\s+/g, " ");
    const longWords = co.split(" ").filter((w) => w.replace(/[^A-Za-z]/g, "").length >= 3).join(" ");
    return isUpper(longWords || co) ? titleCase(co) : co;
  }

  // Best non-conflicting assignment: try each name candidate, then title, then company.
  const byName = cands.filter((c) => c.name > 0).sort((a, b) => b.name - a.name);
  const nameC = byName[0];
  if (nameC) {
    let s = nameC.text.replace(PREFIX, "");
    let prev = "";
    while (prev !== s) { prev = s; s = s.replace(CREDENTIALS, ""); }
    // Drop middle initials ("John Q. Smith"), but keep a leading one: "J. Michael Smith" goes by J. Michael.
    const lead = /^[A-Z]\.\s+\S+\s+\S/.test(s) ? s.slice(0, 2) : "";
    let words = s.replace(/,$/, "").split(" ").filter((w) => !/^[A-Za-z]\.$/.test(w));
    while (words.length > 2 && words[0].replace(/[^A-Za-z]/g, "").length <= 1) words = words.slice(1); // specks before the name
    let split = 1;
    if (words.length >= 3) {
      if (SECOND_FIRST.has(fold(words[1]).toLowerCase()) && !NAME_PARTICLES.has(words[1].toLowerCase())) split = 2;
      if (localSlug && words[1].length >= 2 && localSlug.startsWith(slug(words[0] + words[1])) && !NAME_PARTICLES.has(words[1].toLowerCase())) split = 2;
    }
    out.first_name = (lead ? `${lead} ` : "") + words.slice(0, split).map(nameCase).join(" ");
    out.last_name = words.slice(split).map((w) => (NAME_PARTICLES.has(w.toLowerCase()) && words.length > split + 1 ? cap(w) : nameCase(w))).join(" ");
    used.add(nameC.i);
    if (isWeak(nameC.text)) { flag("first_name", "hard to read"); flag("last_name", "hard to read"); }
    if (byName[1] && byName[1].name > nameC.name - 3 && !local) { flag("first_name", "more than one line looks like a name"); flag("last_name", "more than one line looks like a name"); }
  }

  const titleC = cands.filter((c) => !used.has(c.i) && c.title >= 9).sort((a, b) => b.title - a.title)[0];
  if (titleC) {
    // Titles wrap too: "Store" / "Manager", "Chef de" / "Cuisine", "Executive" ... "Chef".
    const roleOnly = (k: number) => {
      if (k < 0 || k >= lines.length || used.has(k) || k === titleC.i) return null;
      const r = repairTitle(lines[k]);
      if (!r) return null;
      const words = r.text.split(" ").filter(Boolean);
      return words.filter((w) => !CONNECT.test(w)).length <= 3 && words.every((w) => titleWord(w, true) || CONNECT.test(w)) ? r : null;
    };
    let title = titleC.titleText, fixed = titleC.titleFixed;
    used.add(titleC.i);
    const nextK = lines.map((_, k) => k).filter((k) => k > titleC.i && !used.has(k)).slice(0, 3).find((k) => roleOnly(k));
    const nx = nextK !== undefined ? roleOnly(nextK) : null;
    if (nx && nextK !== undefined) { title = `${title} ${nx.text}`; fixed ||= nx.fixed; used.add(nextK); }
    const prevK = [titleC.i - 1, titleC.i - 2].find((k) => k >= 0 && !used.has(k));
    const pv = prevK !== undefined ? roleOnly(prevK) : null;
    if (pv && prevK !== undefined && !STRONG_ROLE.test(fold(pv.text))) { title = `${pv.text} ${title}`; fixed ||= pv.fixed; used.add(prevK); }
    // A lone letter at the end ("Grocery Buyer E") is the label of the next column ("E: anna@...").
    const trimmed = title.replace(/\s+[A-Za-z][.:]?$/, "");
    if (trimmed !== title && trimmed.split(" ").length >= 1) { title = trimmed; fixed = true; }
    out.job_title = isUpper(title) ? titleCase(title) : title;
    if (fixed) flag("job_title", "spelling corrected: check it");
    else if (isWeak(titleC.text)) flag("job_title", "hard to read");
  }

  // No line scored as a title: a person reads the line right under the name as the title
  // ("Deli Department Head", "Wine Steward"). Taken only when it isn't the company; flagged unless it has title words.
  if (!out.job_title && nameC) {
    const under = cands.find((c) => c.i > nameC.i && !used.has(c.i) && c.i <= nameC.i + 2);
    const line = under?.text ?? "";
    const words = line.split(" ").filter(Boolean);
    const roleHits = (fold(line).match(ROLE) ?? []).length;
    if (under && words.length <= 6 && !/\d|@|www/i.test(line) && !LEGAL.test(fold(line)) && under.title > -10 && (under.company < 6 || cands.some((c) => c !== under && !used.has(c.i) && c.company > under.company))) {
      out.job_title = isUpper(line) ? titleCase(line) : line;
      used.add(under.i);
      if (roleHits < 2) flag("job_title", "read from its place under the name: check it");
    }
  }

  const coC = cands.filter((c) => !used.has(c.i) && c.company >= 6).sort((a, b) => b.company - a.company || a.i - b.i)[0];
  if (coC) {
    out.company = joinCompany(coC.i);
    if (isWeak(coC.text)) flag("company", "hard to read");
  } else {
    // A company made only of tail words ("Hospitality Group", "INC.") still anchors the name.
    const tail = lines.findIndex((l, i) => !used.has(i) && isCoTail(l));
    if (tail >= 0) out.company = joinCompany(tail);
    if (out.company && isCoTail(out.company)) { flag("company", "only part of the company name was found"); }
  }
  out.company = out.company.replace(/\.\s+(inc|llc|ltd|corp|co)\b/i, ", $1").replace(/\s(CoO|C0O|Co0|C0|Cc)\.?(\s|$)/, " Co.$2").replace(/[,;:\s]+$/, "");

  // 7. Cross-checks and fall-backs ---------------------------------------------------

  // Email whose "@" was read as a letter ("luciaGhudsonvalley.it"): find the website's
  // domain inside a line and take what comes before it as the first part.
  if (!out.email && siteDomain) {
    const base = siteDomain.split(".")[0];
    for (let i = 0; i < lines.length && !out.email && base.length >= 4; i++) {
      const t = lines[i].replace(/\s*\.\s*/g, ".").replace(/\s*_\s*/g, "_");
      const low = t.toLowerCase();
      const at = low.indexOf(base);
      if (at < 3 || /www\.$/.test(low.slice(0, at))) continue;
      const start = low.lastIndexOf(" ", at) + 1;
      let loc = low.slice(start, at).replace(/^[^a-z]+/, "");
      if (/[g6q@]$/i.test(loc)) loc = loc.slice(0, -1);
      if (!/^[a-z][a-z._-]{1,30}$/.test(loc)) continue;
      out.email = `${loc}@${siteDomain}`;
      used.add(i);
      flag("email", "the @ was unclear: check the email");
    }
  }

  // Email domain that is one letter away from the company name ("guifcoast" vs Gulf Coast).
  const fixDomain = (dom: string): string | null => {
    const [b, ...tail] = dom.split(".");
    const cs = slug(out.company);
    // "sigma-alimentos" is Sigma Alimentos as printed: a hyphen is not a reading mistake.
    if (b.length < 5 || !cs || cs.includes(b) || cs.includes(b.replace(/-/g, ""))) return null;
    // A letter changed, lost or added by the reader: "gultfcoast" -> "gulfcoast".
    for (const len of [b.length, b.length - 1, b.length + 1]) {
      for (let k = 0; k + len <= cs.length; k++) {
        const piece = cs.slice(k, k + len);
        if (editDistance(piece, b, 1) === 1) return [piece, ...tail].join(".");
      }
    }
    return null;
  };
  // A big free-mail provider misread by one letter: "outiook.com" -> "outlook.com".
  if (out.email) {
    const [loc0, dom0] = out.email.split("@");
    const [b0, ...tail0] = dom0.split(".");
    const known = ["gmail", "yahoo", "hotmail", "outlook", "icloud", "comcast", "verizon", "libero", "protonmail"].find((k) => k !== b0 && editDistance(k, b0, 1) === 1);
    if (known && !FREE_MAIL.test(b0)) { out.email = `${loc0}@${[known, ...tail0].join(".")}`; flag("email", "corrected to a known mail provider: check it"); }
  }
  // The website printing the same domain as the email confirms it: then it is the company name that was misread
  // (checked further down), and the email is left alone.
  const domainConfirmed = !!out.website && out.website.replace(/^www\./, "") === out.email.split("@")[1];
  if (out.email && !FREE_MAIL.test(emailDomain.split(".")[0]) && !domainConfirmed) {
    const d = fixDomain(out.email.split("@")[1]);
    if (d) flag("company", "the email spells the company differently: check both");
    if (d) { out.email = `${out.email.split("@")[0]}@${d}`; flag("email", "corrected to match the company: check it"); }
  }
  if (out.website && !domainConfirmed) {
    const d = fixDomain(out.website.replace(/^www\./, ""));
    if (d) { out.website = (out.website.startsWith("www.") ? "www." : "") + d; flag("website", "corrected to match the company: check it"); }
  }

  // Name from the email when no line looked like one: "marco.rossi@" -> Marco Rossi
  if (!out.first_name && local) {
    const bits = local.split(/[._-]/).filter((b) => /^[a-z]{2,}$/.test(b));
    if (bits.length >= 2) {
      out.first_name = cap(bits[0]); out.last_name = bits.slice(1).map(cap).join(" ");
      flag("first_name", "taken from the email"); flag("last_name", "taken from the email");
    } else if (bits.length === 1) {
      out.first_name = cap(bits[0]);
      flag("first_name", "taken from the email"); flag("last_name", "not found on the card");
    }
  }
  if (!out.first_name) { flag("first_name", "not found on the card"); flag("last_name", "not found on the card"); }

  // The name, checked against the email: "Rebecca Rossj" + "rebecca.rossi@" or "Dominic De" +
  // "dominic.deluca@". Only when the email itself was read cleanly.
  if (out.first_name && out.last_name && local && !out.flags.includes("email")) {
    const bits = local.replace(/\d+$/, "").split(/[._-]/).filter(Boolean);
    const f = slug(out.first_name), la = slug(out.last_name);
    // Same length, one or two letters swapped: the big printed name was misread ("Rossj").
    // A letter missing from the email is the email's fault, and is fixed further down.
    const swapped = (a: string, b: string) => a.length === b.length && a[0] === b[0] && editDistance(a, b, 2) <= 2;
    if (bits.length === 2 && bits[0] === f && bits[1] !== la && bits[1].length >= 3 && (swapped(bits[1], la) || (bits[1].startsWith(la) && la.length >= 2))) {
      out.last_name = nameCase(bits[1]);
      flag("last_name", "taken from the email: check the spelling");
    } else if (bits.length === 2 && bits[1] === la && bits[0] !== f && bits[0].length >= 3 && swapped(bits[0], f)) {
      out.first_name = nameCase(bits[0]);
      flag("first_name", "taken from the email: check the spelling");
    } else if (bits.length === 2 && bits[0] === f && bits[1] === la && /\s/.test(out.last_name) && !out.last_name.split(" ").some((w) => NAME_PARTICLES.has(w.toLowerCase()))) {
      out.last_name = nameCase(bits[1]); // "L Aroc Ca" + "larocca@" -> "Larocca"
      flag("last_name", "taken from the email: check the spelling");
    } else if (bits.length === 1 && bits[0].startsWith(f) && bits[0].length > f.length + 2) {
      const restL = bits[0].slice(f.length);
      if (restL !== la && (swapped(restL, la) || (restL.startsWith(la) && la.length >= 2))) { out.last_name = nameCase(restL); flag("last_name", "taken from the email: check the spelling"); }
    }
  }

  // Repair the email's first part from the name when the reader lost or changed a letter:
  // "ebecca.schmidt@" with name Rebecca Schmidt -> "rebecca.schmidt@".
  if (out.email && out.first_name && out.last_name) {
    const f = slug(out.first_name), la = slug(out.last_name);
    const patterns = [`${f}.${la}`, `${f[0]}${la}`, f, `${f}${la}`, `${f}_${la}`, `${f[0]}.${la}`, `${f}${la[0]}`, `${f}.${la[0]}`, `${la}.${f}`, `${f}-${la}`, `${f[0]}_${la}`];
    // Double first names and double surnames ("María José Fernández García"): "mjfernandez", "maria.fernandez", "jlmartinez".
    const fw = out.first_name.split(/[\s-]+/).map(slug).filter(Boolean), lw = out.last_name.split(/\s+/).map(slug).filter((w) => w.length > 2);
    if (fw.length > 1 || lw.length > 1) {
      const ini = fw.map((w) => w[0]).join(""), l1 = lw[0] ?? la;
      patterns.push(`${ini}${l1}`, `${ini}.${l1}`, `${ini}${la}`, `${fw[0]}.${l1}`, `${fw[0]}${l1}`, `${fw[0][0]}${l1}`, `${fw[0][0]}.${l1}`, `${f}.${l1}`, fw[0]);
    }
    // Free-mail addresses often end in digits ("mohammedwalker35"): compare without them.
    let loc = local.replace(/(\d)[sS](?=\d|$)/g, "$15").replace(/(\d)[oO](?=\d|$)/g, "$10");
    const digitsTail = loc.match(/\d+$/)?.[0] ?? "";
    loc = loc.slice(0, loc.length - digitsTail.length);
    if (digitsTail && loc + digitsTail !== local) out.email = `${loc}${digitsTail}@${out.email.split("@")[1]}`;
    if (loc === la) { flag("email", "starts with the last name only: check the first letter"); suggest("email", `${f[0]}${la}${digitsTail}@${out.email.split("@")[1]}`); }
    if (!patterns.includes(loc) && loc !== la && /^[a-z._-]+$/.test(loc)) {
      // Never shorten the email to fit the name: "groessmann@" spells "Größmann" the German way (ß = ss, ö = oe),
      // and the reader loses letters from an email, it does not add them.
      const close = patterns.filter((p) => p.length >= 4 && p.length >= loc.length && editDistance(loc, p, 2) <= (p.length >= 8 ? 2 : 1));
      // The reader also adds a letter ("Jjose@" on José's card): offered, not changed.
      const longer = !close.length && patterns.find((p) => p.length >= 3 && p.length === loc.length - 1 && editDistance(loc, p, 1) === 1);
      if (longer) { flag("email", "one letter too many compared with the name?"); suggest("email", `${longer}${digitsTail}@${out.email.split("@")[1]}`); }
      if (close.length) {
        const best = close.sort((a, b) => editDistance(loc, a, 2) - editDistance(loc, b, 2))[0];
        // Only fix the kind of damage the reader does: a lost/changed letter, a lost "." or "_".
        out.email = `${best}${digitsTail}@${out.email.split("@")[1]}`;
        flag("email", "corrected to match the name: check it");
      }
    }
  }

  // Company from the email or website when no line looked like one.
  if (!out.company && domainWord && !FREE_MAIL.test(domainWord)) {
    const idx = lines.findIndex((l, i) => !used.has(i) && slug(l).length >= 4 && (slug(l).includes(domainWord) || domainWord.includes(slug(l))));
    out.company = idx >= 0 ? lines[idx] : titleCase(domainWord.replace(/[-_]/g, " "));
    if (idx >= 0) used.add(idx);
    else flag("company", "guessed from the email address");
  }

  if (!out.email && /@/.test(raw)) {
    flag("email", "an email is on the card but could not be read");
    // "KATHERINE@PRAIRIEF OODGROUP.CO": a gap read inside the domain. Offered joined up, never saved by itself.
    const g = /([A-Za-z0-9._%+'-]+)\s*@\s*([A-Za-z0-9-]+(?:\s+[A-Za-z0-9-]+){1,2})\s?\.\s?([A-Za-z]{2,6})\b/.exec(raw);
    if (g) { out.email = `${g[1]}@${g[2].replace(/\s+/g, "")}.${fixTld(g[3])}`.toLowerCase(); suggest("email", out.email); }
  }
  if (!out.phone && !out.mobile && /\d{3}.{0,3}\d{3}.{0,2}\d{2}/.test(raw)) flag("phone", "a phone number is on the card but could not be read");
  if (out.first_name && /[^\p{L}' .-]/u.test(out.first_name + out.last_name)) { flag("first_name", "odd characters"); flag("last_name", "odd characters"); }

  // --- Last checks: details that disagree with each other are flagged, never saved quietly ---
  const eDom = out.email.split("@")[1] ?? "", eLoc = out.email.split("@")[0] ?? "";
  const freeMail = !eDom || FREE_MAIL.test(eDom.split(".")[0]);
  // Only part of the website or email was read: "group.com" next to "pacificrimgroup.com".
  if (out.website && !freeMail && !out.flags.includes("website")) {
    const wd = out.website.replace(/^www\./, "");
    if (wd !== eDom && eDom.endsWith(wd) && eDom.length - wd.length >= 2) { flag("website", "only the end of the website was read"); suggest("website", `www.${eDom}`); }
    else if (wd !== eDom && wd.endsWith(eDom) && wd.length - eDom.length >= 2 && !out.flags.includes("email")) { flag("email", "only the end of the email's domain was read"); suggest("email", `${eLoc}@${wd}`); }
  }
  // The start of the email lost: "gonzalez@" on Kenji Gonzalez's card that reads "kenji_gonzalez" elsewhere,
  // or a name and an email one letter apart ("Lépez" and "lopez").
  if (out.email && out.first_name && out.last_name && !out.flags.includes("email")) {
    const f = slug(out.first_name.split(" ").pop() ?? ""), la = slug(out.last_name);
    const pats = [`${f}.${la}`, `${f}_${la}`, `${f}${la}`, `${f}-${la}`, `${f[0]}${la}`, `${f[0]}.${la}`, `${f}.${la[0]}`];
    const cut = pats.find((p) => p !== eLoc && p.endsWith(eLoc) && p.length - eLoc.length >= 2 && eLoc.length >= 3 && /[._-]/.test(p.slice(0, p.length - eLoc.length)));
    if (cut) { flag("email", "the start of the email may be missing"); suggest("email", `${cut}@${eDom}`); }
    const locLetters = eLoc.replace(/[^a-z]/g, "");
    for (const [field, part] of [["last_name", la], ["first_name", f]] as const) {
      if (part.length < 4 || locLetters.includes(part) || out.flags.includes(field)) continue;
      for (let k = 0; k + part.length <= locLetters.length; k++) {
        const piece = locLetters.slice(k, k + part.length);
        if (piece[0] === part[0] && editDistance(piece, part, 1) === 1) {
          flag(field, `the email spells it "${piece}"`);
          break;
        }
      }
    }
  }
  // Company name one or two letters off the web address: "Creat Lakes" with greatlakes.com.
  const domBase = (!freeMail ? eDom : out.website.replace(/^www\./, "")).split(".")[0] ?? "";
  if (out.company && domBase.length >= 5 && !out.flags.includes("company")) {
    const coCore = out.company.replace(/[,\s]+(inc|llc|ltd|corp|co|company)\.?$/i, "");
    const cs = slug(coCore);
    if (cs.length === domBase.length && cs !== domBase && editDistance(cs, domBase, 2) <= 2) {
      let k = 0;
      const fixed = coCore.replace(/[A-Za-z0-9]/g, (ch) => { const d = domBase[k++] ?? ch.toLowerCase(); return d === ch.toLowerCase() ? ch : ch === ch.toUpperCase() ? d.toUpperCase() : d; });
      flag("company", "spelled differently from the email/website");
      suggest("company", out.company.replace(coCore, fixed.replace(/^./, (c) => c.toUpperCase())));
    }
  }
  // A garbled company ending: "Northstar Brands LLI.C".
  if (out.company && !out.flags.includes("company")) {
    const last = out.company.split(" ").pop() ?? "";
    if (/^[A-Za-z.]{3,6}$/.test(last) && /[A-Z].*[A-Z]/.test(last) && /\.[A-Za-z]/.test(last) && !/^([A-Za-z]\.){2,4}$/.test(last) && !LEGAL.test(fold(" " + last)) && !LEGAL.test(fold(out.company))) {
      const forms = ["LLC", "Inc.", "Ltd.", "Corp.", "Co.", "S.r.l.", "S.p.A."];
      const best = forms.find((x) => editDistance(slug(x), slug(last), 1) <= 1);
      flag("company", "the end of the company name is unclear");
      if (best) suggest("company", out.company.replace(/\S+$/, best));
    }
  }
  // A phone label stuck to the name: "Baker Main", "Colombo Telephone".
  if (out.last_name && new RegExp(`\\s(${LABEL_WORDS})$`, "i").test(out.last_name)) {
    flag("last_name", "a label may be stuck to the name");
    suggest("last_name", out.last_name.replace(/\s+\S+$/, ""));
  }

  // Email and website spelled differently: suggest the spelling closest to the company name.
  if (out.flags.includes("email") && out.flags.includes("website") && out.email && out.website && out.company) {
    const cs = slug(out.company), ed = out.email.split("@")[1], wd = out.website.replace(/^www\./, "");
    const near = (d: string) => editDistance(d.split(".")[0], cs, 4);
    const best = near(ed) <= near(wd) ? ed : wd;
    if (best !== ed) suggest("email", `${out.email.split("@")[0]}@${best}`);
    if (best !== wd) suggest("website", `www.${best}`);
  }
  // Numbers checked against the world's numbering plans (Google's libphonenumber, as CamCard and
  // Covve do): a number that can't exist (a digit dropped or added, an area code that doesn't
  // exist) was misread, so it is flagged for a check instead of being saved silently.
  for (const k of ["phone", "mobile"] as const) {
    const v = out[k];
    if (!v || out.flags.includes(k)) continue;
    const cc = (out.country || "PE").toUpperCase();
    // Mexican mobiles are still printed with the old "1" after +52 ("+52 1 55 ..."): same number.
    const tidy = v.replace(/^\+?52[\s.-]*1[\s.-]+(?=\d)/, "+52 ");
    const tries = [parsePhoneNumberFromString(tidy, (/^[A-Z]{2}$/.test(cc) ? cc : "PE") as CountryCode)];
    // A number printed without its country code on a foreign card is often a US number.
    if (!/^\s*\+/.test(v) && cc !== "PE") tries.push(parsePhoneNumberFromString(tidy, "PE"));
    if (tries.some((p) => p?.isValid())) continue;
    if (!tries.some((p) => p?.isPossible())) flag(k, "too many or too few digits for a real number");
    else flag(k, "not a real number in that country: a digit may be misread");
  }
  out.rest = [...lines.filter((_, i) => !used.has(i)), ...extraPhones];
  return out;
}

/**
 * Does a card read with the English-only reader look European or Latin American?
 * Then it is read again with the six-language reader, so accents and words come out right.
 * English cards skip that second reading and stay fast.
 */
export function looksForeign(raw: string, f: CardFields): boolean {
  if (f.country) return true;
  if ([f.phone, f.mobile, f.fax].some((p) => /^\+(?!1)/.test(p) || /^0[1-9]/.test(p))) return true;
  if (/\.(it|es|fr|de|pt|nl|be|at|ch|lu|eu|mx|ar|cl|co|pe|br|com\.mx)$/.test(f.email.split("@")[1] ?? "") || /\.(it|es|fr|de|pt|nl|be|at|ch|eu|mx|ar)$/.test(f.website)) return true;
  if (f.zip && !f.province) return true;
  const t = fold(raw).toLowerCase();
  return /\b(telefono|telf|tlf|tfno|movil|celular|cellulare|portable|handy|telemovel|telefon|mobil|fisso|ufficio|correo|courriel|calle|avenida|avda|rue|strasse|str\.|via|viale|piazza|rua|gmbh|s\.l\.|sarl|srl|s\.r\.l|spa|s\.p\.a|lda|ltda|b\.v\.|s\.a\.|p\.?\s?iva|nif|cif|siret|gerente|director[a]?|directeur|responsable|responsabile|acquisti|compras|ventas|achats|einkauf|geschaftsfuhrer|diretor)\b/.test(t) || /[^\x00-\x7f]/.test(raw.replace(/[‘’“”•·–—©®°«»|¦]/g, ""));
}

/**
 * The photo is read twice (two clean-ups). Where the second reading gives a
 * different value for a field, the scanner can't be sure: flag it.
 */
export function crossCheck(best: CardFields, others: CardFields[]): CardFields {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const fields: CardField[] = ["first_name", "last_name", "company", "job_title", "email", "phone", "mobile", "city", "province", "website"];
  for (const o of others) {
    // Street and zip have no box of their own to flag: a disagreement there is shown on the city.
    for (const k of ["street", "zip"] as const) {
      if (n(best[k]) && n(o[k]) && n(best[k]) !== n(o[k]) && !best.flags.includes("city")) { best.flags.push("city"); best.reasons.city ??= `the address could also read "${o[k]}"`; }
    }
  }
  for (const o of others) for (const f of fields) {
    if (n(best[f]) && n(o[f]) && n(best[f]) !== n(o[f]) && !best.flags.includes(f)) {
      best.flags.push(f);
      best.reasons[f] ??= `the card could also read "${o[f]}"`;
    }
  }
  return best;
}

/**
 * Put the front and back of a card together. The front wins; the back fills
 * what the front lacks (many cards print the address, a second phone or the
 * website on the back). When both sides print the same kind of detail
 * differently, the field is flagged for a check.
 */
export function mergeSides(front: CardFields, back: CardFields | null): CardFields {
  if (!back) return front;
  const out: CardFields = { ...front, rest: [...front.rest, ...back.rest], flags: [...front.flags], reasons: { ...front.reasons } };
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const keys = ["first_name", "last_name", "company", "job_title", "email", "phone", "mobile", "fax", "street", "zip", "city", "province", "website", "country"] as const;
  for (const k of keys) {
    if (!out[k] && back[k]) {
      out[k] = back[k];
      if (back.flags.includes(k as CardField) && !out.flags.includes(k as CardField)) { out.flags.push(k as CardField); if (back.reasons[k as CardField]) out.reasons[k as CardField] = back.reasons[k as CardField]; }
    } else if (out[k] && back[k] && n(out[k]) !== n(back[k]) && ["email", "website"].includes(k) && !out.flags.includes(k as CardField)) {
      out.flags.push(k as CardField);
      out.reasons[k as CardField] = `the back of the card reads "${back[k]}"`;
    }
  }
  // A second number on the back: keep it as the mobile or office line if that slot is free.
  if (back.phone && out.phone && n(back.phone) !== n(out.phone) && !out.mobile && n(back.phone) !== n(out.mobile)) out.mobile = back.phone;
  return out;
}
