/** Liturgical "seasonal walks" — short guided journeys through the places of a church-calendar
 * story, auto-surfaced (as a dismissible banner, not a modal) only while today's date falls inside
 * the walk's season window. Each stop drives the existing map-focus + go-to-reference paths, so a
 * reader steps through the story on the map and in the text together. */

export type SeasonWindow = {
  startMonth: number; // 1-12
  startDay: number;
  endMonth: number; // 1-12 — may be numerically before startMonth (a window wrapping New Year)
  endDay: number;
};

export type SeasonalWalkStop = {
  /** 1-based order in the walk. */
  position: number;
  /** Must match an `id` in src/data/locations.ts or src/data/pois.ts — App.tsx resolves against
   * locations first, then POIs, and feeds it to the matching select/focus handler. */
  locationId: string;
  /** Short stop title shown in the walk view, e.g. "Gethsemane — the long night". */
  label: string;
  /** Book names must match src/data/bibleBooks.ts exactly (same rule as dailyVerse.ts). */
  reference: { book: string; chapter: number; verse?: number };
  /** One or two sentences tying the place to this moment of the story — same historical-devotional
   * register as DailyVerseEntry.hook. */
  blurb: string;
  /** [lng, lat] waypoints the route line passes through on its way FROM the previous stop TO this
   * one (endpoints excluded) — not stops, just road. Without them the line is a straight segment,
   * which is only acceptable when the straight line stays on land. Every overland leg that would
   * otherwise cut across sea or lake must carry waypoints following a plausible ancient road. */
  pathFromPrevious?: [number, number][];
};

/** The in-season invitation (components/SeasonalWalkPrompt.tsx). The picture must be public domain
 * and hosted from public/seasonal-walks/ — never hotlinked, never AI-made, never a modern photo. */
export type SeasonalWalkPromptArt = {
  /** Path under public/, e.g. "/seasonal-walks/x.webp". */
  image: string;
  alt: string;
  /** CSS object-position for the cropped frame, so the subject stays in view at every width. */
  focus: string;
  /** Artist, title and date, shown in small type under the picture. */
  credit: string;
  /** The Wikimedia Commons file page that records the public-domain status. */
  sourceUrl: string;
  /** One warm line under the title. */
  invite: string;
};

export type SeasonalWalk = {
  id: string;
  title: string;
  tagline: string;
  /** Single emoji used in the invitation, the map Options row and the walk view header. */
  emoji: string;
  season: SeasonWindow;
  /** Map zoom for each stop. Omit for the app's usual pin zoom (country scale). A walk whose stops
   * sit a few hundred metres apart (Holy Week, all in Jerusalem) needs street scale, or every stop
   * lands on the same spot. */
  stopZoom?: number;
  prompt: SeasonalWalkPromptArt;
  stops: SeasonalWalkStop[];
};

export const SEASONAL_WALKS: SeasonalWalk[] = [
  {
    id: "holy-week-jerusalem",
    title: "Holy Week in Jerusalem",
    tagline: "Follow the road to the cross",
    emoji: "🕊️",
    // Wide enough to cover nearly every Western and Eastern Easter date.
    season: { startMonth: 3, startDay: 15, endMonth: 4, endDay: 25 },
    // Golgotha and the Garden Tomb are ~500 m apart: about 50px at 14, one blob at 8.5.
    stopZoom: 14,
    prompt: {
      image: "/seasonal-walks/holy-women-at-the-tomb-bouguereau-1890.webp",
      alt: "Three women in dark cloaks at the open tomb, an angel in white light inside",
      focus: "50% 38%",
      credit: "William-Adolphe Bouguereau, The Holy Women at the Tomb, 1890. Public domain.",
      sourceUrl:
        "https://commons.wikimedia.org/wiki/File:William_Adolphe_Bouguereau_-_De_heilige_vrouwen_bij_het_graf_-_1580_-_Royal_Museum_of_Fine_Arts_Antwerp.tiff",
      invite: "Walk with Jesus through his last week, from Bethany to the empty tomb, on the map and in Scripture.",
    },
    stops: [
      {
        position: 1,
        locationId: "bethany",
        label: "Bethany — the week begins",
        reference: { book: "John", chapter: 12, verse: 1 },
        blurb:
          "Six days before Passover, Jesus returned to the village of Mary, Martha, and Lazarus on the far side of the Mount of Olives — the quiet base he would walk from each day of his final week.",
      },
      {
        position: 2,
        locationId: "bethphage",
        label: "Bethphage — a colt is waiting",
        reference: { book: "Matthew", chapter: 21, verse: 1 },
        blurb:
          "From this small village on the mount's eastern slope, Jesus sent two disciples ahead for a donkey's colt — deliberately staging the humble royal entry Zechariah had foreseen five centuries earlier.",
      },
      {
        position: 3,
        locationId: "mount-of-olives",
        label: "Mount of Olives — Jesus weeps over the city",
        reference: { book: "Luke", chapter: 19, verse: 41 },
        blurb:
          "Cresting the ridge, the whole city suddenly spread out below him, Jesus wept over Jerusalem even as the crowds around him shouted 'Hosanna.'",
      },
      {
        position: 4,
        locationId: "jerusalem",
        label: "Jerusalem — cleansing the temple",
        reference: { book: "Matthew", chapter: 21, verse: 12 },
        blurb:
          "Inside a temple compound that swelled to hundreds of thousands of pilgrims at Passover, Jesus overturned the money-changers' tables and reclaimed the courts as a house of prayer.",
      },
      {
        position: 5,
        locationId: "upper-room",
        label: "The Upper Room — a final meal",
        reference: { book: "Luke", chapter: 22, verse: 19 },
        blurb:
          "In a borrowed room on Jerusalem's western hill, Jesus reshaped the Passover meal around himself — 'this is my body, given for you' — the night before the cross.",
      },
      {
        position: 6,
        locationId: "gethsemane",
        label: "Gethsemane — the long night",
        reference: { book: "Matthew", chapter: 26, verse: 39 },
        blurb:
          "Among the olive presses at the mount's foot — some of the trees there today are centuries old — Jesus prayed 'not as I will, but as you will,' and was betrayed with a kiss.",
      },
      {
        position: 7,
        locationId: "golgotha",
        label: "Golgotha — the Place of the Skull",
        reference: { book: "John", chapter: 19, verse: 17 },
        blurb:
          "Outside the city wall, on the rise the Romans used for public executions, Jesus was crucified between two criminals under a sign reading 'King of the Jews.'",
      },
      {
        position: 8,
        locationId: "garden-tomb",
        label: "The empty tomb — he is risen",
        reference: { book: "Matthew", chapter: 28, verse: 6 },
        blurb:
          "At first light on the third day, the women found the stone rolled away and heard the words that changed everything: 'He is not here; he has risen, just as he said.'",
      },
    ],
  },
  {
    id: "road-to-bethlehem",
    title: "The Road to Bethlehem",
    tagline: "Trace the nativity journey",
    emoji: "⭐",
    // Advent through Epiphany (Jan 6) — the window wraps New Year.
    season: { startMonth: 12, startDay: 1, endMonth: 1, endDay: 6 },
    prompt: {
      image: "/seasonal-walks/adoration-of-the-shepherds-honthorst-1622.webp",
      alt: "Mary, Joseph and shepherds gathered by candlelight around the infant Jesus in the manger",
      focus: "50% 62%",
      credit: "Gerard van Honthorst, Adoration of the Shepherds, 1622. Public domain.",
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Gerard_van_Honthorst_-_Adoration_of_the_Shepherds_(1622).jpg",
      invite: "Follow Mary and Joseph from Nazareth to the manger in Bethlehem, and on into Egypt, stop by stop on the map.",
    },
    stops: [
      {
        position: 1,
        locationId: "nazareth",
        label: "Nazareth — the announcement",
        reference: { book: "Luke", chapter: 1, verse: 31 },
        blurb:
          "In a Galilean hill village so small it goes unmentioned in the Old Testament, the angel Gabriel told a young woman named Mary she would bear the Son of the Most High.",
      },
      {
        position: 2,
        // Luke 1:39 names no town. The pin is the traditional site; the label and blurb say so.
        locationId: "ein-karem",
        label: "The hill country of Judah — Mary visits Elizabeth",
        reference: { book: "Luke", chapter: 1, verse: 39 },
        blurb:
          "Mary hurried south to 'a town in the hill country of Judah,' where Elizabeth's unborn child leapt at her greeting and Mary answered with the Magnificat. Luke doesn't name the town; Christian tradition places it at Ein Karem, west of Jerusalem, which is where the map marks it.",
        // North–south along the central hill-country ridge (Jenin, Shechem, Bethel).
        pathFromPrevious: [
          [35.3, 32.46],
          [35.28, 32.21],
          [35.22, 31.93],
        ],
      },
      {
        position: 3,
        locationId: "bethlehem",
        label: "Bethlehem — no room at the inn",
        reference: { book: "Luke", chapter: 2, verse: 7 },
        blurb:
          "After about three months Mary went home to Nazareth (Luke 1:56). Then a census order sent Joseph and Mary south to David's hometown, where the promised Son was laid in a manger. Luke doesn't say which road they took; the line follows the Jordan valley, one usual route between Galilee and Judea.",
        // Back home up the ridge (Luke 1:56), then from Nazareth down the Jordan valley by Beth-shean
        // and Jericho, and up to Jerusalem and Bethlehem (Luke 2:4).
        pathFromPrevious: [
          [35.22, 31.93],
          [35.28, 32.21],
          [35.3, 32.46],
          [35.3032, 32.7021],
          [35.5, 32.5],
          [35.51, 32.32],
          [35.5, 32.1],
          [35.47, 31.95],
          [35.44, 31.87],
          [35.23, 31.78],
        ],
      },
      {
        position: 4,
        // Luke 2:8 says only "in the same region"; the pin is the traditional site east of town.
        locationId: "shepherds-field",
        label: "The shepherds' fields — good news of great joy",
        reference: { book: "Luke", chapter: 2, verse: 10 },
        blurb:
          "Shepherds keeping watch over their flocks by night 'in the same region' became the first to hear that the Messiah was born. Luke gives no exact spot; tradition places the fields at Beit Sahour, just east of Bethlehem.",
      },
      {
        position: 5,
        // Matthew 2 says only "Egypt". The "egypt" location is a generic eastern-Delta point, not a site.
        locationId: "egypt",
        label: "Egypt — the flight by night",
        reference: { book: "Matthew", chapter: 2, verse: 14 },
        blurb:
          "Warned in a dream after the Magi's visit, Joseph took the child and his mother to Egypt by night, out of Herod's reach. Scripture doesn't say where in Egypt they stayed, so the map marks Egypt only generally, in the Nile Delta at the end of the coast road. Later tradition fills the gap: the Coptic Orthodox Church honours a Holy Family route through many Egyptian sites and keeps a feast of their entry into Egypt on 24 Pashons (1 June), but those sites are devotional tradition, not part of the biblical account.",
        // Down to the coast and the Way of the Sea: Beit Guvrin, Gaza, Rafia, El-Arish, south of
        // Lake Bardawil to Pelusium, then into the eastern Delta.
        pathFromPrevious: [
          [35.2024, 31.7054],
          [34.9, 31.61],
          [34.47, 31.5],
          [34.32, 31.34],
          [34.26, 31.28],
          [34.1, 31.19],
          [33.8, 31.11],
          [33.45, 31.03],
          [33.0, 30.98],
          [32.75, 30.98],
          [32.55, 31.03],
          [32.25, 30.88],
        ],
      },
      {
        position: 6,
        locationId: "nazareth",
        label: "Return to Nazareth",
        reference: { book: "Matthew", chapter: 2, verse: 23 },
        blurb:
          "After Herod died, the family came back to the land of Israel. Afraid of Herod's son Archelaus, who ruled Judea, Joseph turned aside to Galilee and settled in Nazareth (Matthew 2:22-23). Matthew gives no route; the line follows the coast road north and crosses into the Jezreel valley.",
        // Back along the Sinai coast road to Gaza, north up the coastal plain (Ashkelon, Ashdod,
        // Lydda, Antipatris), then through the Wadi Ara pass by Megiddo into the Jezreel valley.
        pathFromPrevious: [
          [32.25, 30.88],
          [32.55, 31.03],
          [32.75, 30.98],
          [33.0, 30.98],
          [33.45, 31.03],
          [33.8, 31.11],
          [34.1, 31.19],
          [34.26, 31.28],
          [34.32, 31.34],
          [34.47, 31.5],
          [34.6, 31.66],
          [34.68, 31.78],
          [34.76, 31.87],
          [34.89, 31.95],
          [34.93, 32.1],
          [35.0, 32.3],
          [35.07, 32.44],
          [35.18, 32.585],
        ],
      },
    ],
  },
];

/** "Luke 2:7" / "Luke 2"-style string — the exact shape BiblePanel's parseBookChapter understands
 * (same contract as formatDailyReference in dailyVerse.ts). */
export function formatWalkStopReference(stop: SeasonalWalkStop): string {
  const { book, chapter, verse } = stop.reference;
  return verse === undefined ? `${book} ${chapter}` : `${book} ${chapter}:${verse}`;
}

/** True when the local calendar date falls inside the window, including windows that wrap New Year
 * (e.g. Dec 1 – Jan 6). Compared on month/day only — the year never matters. */
export function isDateInSeason(date: Date, season: SeasonWindow): boolean {
  const md = (date.getMonth() + 1) * 100 + date.getDate();
  const start = season.startMonth * 100 + season.startDay;
  const end = season.endMonth * 100 + season.endDay;
  return start <= end ? md >= start && md <= end : md >= start || md <= end;
}

/** The first walk whose season window contains today, or null outside every window. */
export function getActiveSeasonalWalk(date: Date = new Date()): SeasonalWalk | null {
  return SEASONAL_WALKS.find((walk) => isDateInSeason(date, walk.season)) ?? null;
}
