# Receptsamlaren

En enkel app för iPhone som samlar recept från Instagram (reels, inlägg och händelser) på ett ställe och delar dem snyggt.

Appen är en webbapp som installeras på hemskärmen via Safari. Den fungerar utan nätverk, och recepten sparas bara på telefonen.

## Installera på iPhone

1. Öppna `https://sbconsult.github.io/recept/` i **Safari**
2. Tryck på Dela-knappen och välj **Lägg till på hemskärmen**
3. Öppna appen från hemskärmen, inte från Safari. Safari och hemskärmsappen sparar recept var för sig

## Spara ett recept

| Steg | Gör så här |
|---|---|
| Länken | I Instagram: Dela → **Kopiera länk**. I appen: **Lägg till** → **Klistra in** |
| Texten | Kopiera bildtexten. Går den inte att markera: ta en skärmdump, öppna den i Bilder, tryck och håll på texten → **Markera alla** → **Kopiera** (Livetext) |
| Fyll i | Tryck **Klistra in** igen. Appen fyller i namn, ingredienser, steg, portioner, tid och kategori |
| Kontrollera | Titta igenom fälten, lägg gärna till en bild och tryck **Spara** |

- Händelser försvinner efter 24 timmar. Spara alltid skärmdump och text, inte bara länken
- Står receptet bara i videon får du skriva in det själv, eller ta en skärmdump av bilden där ingredienserna visas och kopiera texten ur den

## Dela

Öppna ett recept → **Dela receptet**:

- **Bild**: ett designat receptkort (1080 px brett) för Meddelanden, WhatsApp, Instagram eller Bilder
- **Länk**: receptet ligger i själva länken och öppnas som en webbsida. Mottagaren kan spara det i sin egen Receptsamlaren. Bilden följer inte med i länken
- **Text**: en ren lista med ingredienser och numrerade steg

Personliga anteckningar delas aldrig.

## Säkerhetskopia

Recepten finns bara i appen på telefonen. Tas appen bort från hemskärmen försvinner de. Ta därför en säkerhetskopia då och då: **⋯** på startsidan → **Säkerhetskopiera** → spara filen i Filer eller iCloud Drive. Återställ med **⋯** → **Återställ från säkerhetskopia**.

## Publicering

Allt i `app/` publiceras till GitHub Pages när `main` ändras, efter att testerna har gått igenom (`.github/workflows/pages.yml`).

Första gången: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Kör sedan arbetsflödet under **Actions → Publish app → Run workflow**.

## Teknik

- Ren HTML, CSS och JavaScript utan byggsteg och utan beroenden
- `app/js/parser.js` tolkar inklistrad text (svenska och engelska) till titel, ingredienser och steg
- `app/js/share.js` ritar receptkortet, formaterar texten och packar receptet i en komprimerad länk
- `app/js/db.js` sparar recepten i IndexedDB på telefonen
- `app/sw.js` gör att appen fungerar utan nätverk. Uppdateringar syns andra gången appen öppnas
- Typsnitten Fraunces och Inter (SIL Open Font License) ligger i `app/fonts/`
- Tester: `npm test` (tolkaren, texten och länkarna). Kräver Node 22
- Lokalt: `python3 -m http.server 8000 --directory app` och öppna `http://localhost:8000`
