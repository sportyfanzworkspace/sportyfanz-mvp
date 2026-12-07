"use client";

import { apiFetch } from "@/lib/api";
import PollFeed from "@/components/polls/poll-feed";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Crown,
  Plus,
  Target,
} from "lucide-react";
import type { HomeNewsStory } from "@/lib/news-feed";
import Image from "next/image";

type FootballMatch = {
  id: number;
  fixtureId: number;
  homeTeam: string;
  awayTeam: string;
  homeTeamShortName: string | null;
  awayTeamShortName: string | null;
  homeTeamLogo: string | null;
  awayTeamLogo: string | null;
  competition: string;
  venue: string | null;
  scheduledAt: string;
  startedAt: string | null;
  endedAt: string | null;
  status: string;
  providerStatus?: string;
  elapsed?: number | null;
  homeScore: number | null;
  awayScore: number | null;
  kickoffTimeConfirmed?: boolean;
};

type FootballFeed = {
  liveMatches: FootballMatch[];
  upcomingMatches: FootballMatch[];
};


type FanSport = {
  id: number;
  name: string;
  slug: string;
};

type SportsResponse = {
  success: boolean;
  sports: FanSport[];
  followedSportIds: number[];
};

type HomeHeroSlide = {
  id: string;
  type: "NEWS" | "ADVERTISEMENT" | "SPONSORED" | "PROMOTION";
  eyebrow: string;
  title: string;
  description: string;
  image: string;
  actionLabel: string;
  href: string;
};


function getLagosDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  const date = new Date(
    `${values.year}-${values.month}-${values.day}T12:00:00Z`
  );

  date.setUTCDate(date.getUTCDate() + offsetDays);

  return date.toISOString().slice(0, 10);
}

type HomePageProps = {
  initialNews: HomeNewsStory[];
  initialWelcome: boolean;
};

export default function HomePage({
  initialNews,
  initialWelcome,
}: HomePageProps) {
  const [isAuthenticatedFan, setIsAuthenticatedFan] = useState(false);
  const [fanName, setFanName] = useState("SportyFanz Fan");
  const [fanInitials, setFanInitials] = useState("S");
  const [fanPoints, setFanPoints] = useState(0);
  const [upcomingMatches, setUpcomingMatches] = useState<FootballMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [matchesError, setMatchesError] = useState("");
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [matchDay, setMatchDay] = useState<"today" | "tomorrow" | "custom">("today");
  const [fanSports, setFanSports] = useState<FanSport[]>([]);
  const [sportsLoading, setSportsLoading] = useState(true);
  const [sportsError, setSportsError] = useState("");
  const [selectedDate, setSelectedDate] = useState(getLagosDate);
  const [selectedSportSlug, setSelectedSportSlug] = useState("football");
  const [activeHeroSlide, setActiveHeroSlide] = useState(0);
  const [featuredNews, setFeaturedNews] =
   useState<HomeNewsStory | null>(initialNews[0] ?? null);
  const [liveNews, setLiveNews] =
   useState<HomeNewsStory[]>(initialNews.slice(0, 4));
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [checkedInToday, setCheckedInToday] = useState(false);
  const [checkInMessage, setCheckInMessage] = useState("");
  const [progressionPoints, setProgressionPoints] = useState(0);
  const [fanLevel, setFanLevel] = useState("NEW_FAN");
  const [showWelcome, setShowWelcome] = useState(initialWelcome);

  const homeHeroSlides: HomeHeroSlide[] = [
   {
    id: "news",
    type: "NEWS",
    eyebrow: featuredNews?.category || "SPORTS NEWS",
    title: featuredNews
      ? featuredNews.seoHeadline?.trim() || featuredNews.title
      : "Latest Sports Stories",
    description: featuredNews?.feedSummary ||
      "Catch the latest sports headlines, match updates and stories that matter to fans.",
    image: featuredNews?.image ||
      "https://images.unsplash.com/photo-1522778119026-d647f0596c20?auto=format&fit=crop&w=1400&q=85",
    actionLabel: "Explore Sports News",
    href: featuredNews
     ? `/news/article?url=${encodeURIComponent(featuredNews.link)}`
     : "/news",
   },
  {
    id: "advertisement",
    type: "ADVERTISEMENT",
    eyebrow: "ADVERTISEMENT",
    title: "Connect Your Brand with Sports Fans",
    description:
      "Discover opportunities to reach an engaged sports community on SportyFanz.",
    image:
      "https://images.unsplash.com/photo-1579952363873-27f3bade9f55?auto=format&fit=crop&w=1400&q=85",
    actionLabel: "Explore SportyFanz",
    href: "/discover",
  },
  {
    id: "sponsored",
    type: "SPONSORED",
    eyebrow: "SPONSORED CAMPAIGN",
    title: "Where Brands Meet the Fans",
    description:
      "Bring your sports campaign closer to the people who live and breathe the game.",
    image:
      "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?auto=format&fit=crop&w=1400&q=85",
    actionLabel: "Discover More",
    href: "/discover",
  },
  {
    id: "promotion",
    type: "PROMOTION",
    eyebrow: "FAN REWARDS",
    title: "Your Passion Deserves Rewards",
    description:
      "Explore rewards and discover more ways to participate in your sports world.",
    image:
      "https://images.unsplash.com/photo-1461896836934-ffe607ba8211?auto=format&fit=crop&w=1400&q=85",
    actionLabel: "Explore Rewards",
    href: "/rewards",
  },
];

const activeHero =
  homeHeroSlides[activeHeroSlide % homeHeroSlides.length];

function moveHomeHero(direction: number) {
  setActiveHeroSlide(
    (current) =>
      (current + direction + homeHeroSlides.length) %
      homeHeroSlides.length
  );
}


  useEffect(() => {
    let active = true;

  async function loadFan() {
    try {
      const response = await apiFetch("/api/auth/me", {
        cache: "no-store",
      });
      if (response.status === 401) {
       return;
      }

      if (!response.ok) return;

      const data = await response.json();
      const user = data.user;

      if (!active || !user) return;

      setIsAuthenticatedFan(true);

      const name =
        user.name?.trim() ||
        user.username ||
        user.email ||
        "SportyFanz Fan";

      setFanName(name);
      setFanPoints(user.totalPoints ?? 0);
      setFanInitials(
        name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part: string) => part[0])
          .join("")
          .toUpperCase()
      );
    } catch (error) {
      console.error("Unable to load home profile:", error);
    }
  }


  loadFan();

  return () => {
    active = false;
  };
 }, []);


useEffect(() => {
  let active = true;

  async function loadFanSports() {
    setSportsLoading(true);
    setSportsError("");

    try {
      const response = await apiFetch("/api/sports", {
        cache: "no-store",
      });

      const data: SportsResponse = await response.json();

      if (!response.ok || !data.success) {
        throw new Error("Unable to load available sports.");
      }

      if (!active) return;

      const sports = (data.sports ?? []).filter(
        (sport: FanSport) =>
          !["badminton", "formula-1", "athletics"].includes(
            sport.slug
          )
      );




      setFanSports(sports);

      setSelectedSportSlug((current) => {
        if (sports.some((sport) => sport.slug === current)) {
          return current;
        }

        return sports[0]?.slug ?? "";
      });
    } catch {
      if (!active) return;

      setSportsError("Unable to load available sports.");
      setFanSports([]);
    } finally {
      if (active) setSportsLoading(false);
    }
  }

  loadFanSports();

  return () => {
    active = false;
  };
}, []);


useEffect(() => {
  let active = true;

  async function loadMatches() {
    setMatchesLoading(true);
    setMatchesError("");

    try {
      if (!selectedSportSlug) {
        setUpcomingMatches([]);
        return;
      }

      const query = selectedDate
        ? `?date=${encodeURIComponent(selectedDate)}`
        : "";

       const response = await apiFetch(
        `/api/matches/${encodeURIComponent(selectedSportSlug)}${query}`,
        { cache: "no-store" }
      );

      const data = await response.json();

      if (!active) return;

      if (!response.ok || !data?.success) {
        setMatchesError(
          data?.message ??
            `${selectedSportSlug} fixtures are temporarily unavailable.`
        );
        setUpcomingMatches([]);
        return;
      }

      setUpcomingMatches(data.matches ?? []);

     } catch {
      if (!active) return;

      setMatchesError(
        `Unable to connect to ${selectedSportSlug} fixtures. Please try again later.`
      );
      setUpcomingMatches([]);
    } finally {
      if (active) setMatchesLoading(false);
    }
  }

  loadMatches();

  return () => {
    active = false;
   };
  }, [selectedDate, selectedSportSlug]);

 useEffect(() => {
  let active = true;

  async function loadFeaturedNews() {
    try {
      const response = await apiFetch("/api/news", {
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error("Unable to load sports news.");
      }

      const data: { stories: HomeNewsStory[] } = await response.json();

      const availableStories = (data.stories ?? []).filter(
        (story) => story.image && story.link && story.title
      );

      if (active) {
        setFeaturedNews(availableStories[0] ?? null);
        setLiveNews(availableStories.slice(0, 4));
      }
    } catch (error) {
      console.error("Unable to load home news:", error);
    }
  }

  void loadFeaturedNews();

  return () => {
    active = false;
  };
}, []);

async function handleDailyCheckIn() {
  if (checkInLoading || checkedInToday) return;

  setCheckInLoading(true);
  setCheckInMessage("");

  try {
    const response = await apiFetch("/api/progression/check-in", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to check in.");
    }

    setCheckedInToday(true);

    if (typeof data.progressionPoints === "number") {
      setProgressionPoints(data.progressionPoints);
    }

    if (data.fanLevel) {
      setFanLevel(data.fanLevel);
    }

    setCheckInMessage(
      data.alreadyCheckedIn
        ? "You've already checked in today."
        : "Success! You earned 5 progression points."
    );
  } catch (error) {
    setCheckInMessage(
      error instanceof Error
        ? error.message
        : "Unable to complete check-in."
    );
  } finally {
    setCheckInLoading(false);
  }
}

useEffect(() => {
  async function loadCheckInStatus() {
    try {
      const response = await apiFetch("/api/progression/check-in", {
        cache: "no-store",
      });

      if (!response.ok) return;

      const data = await response.json();

      setCheckedInToday(data.checkedInToday === true);

      if (typeof data.progressionPoints === "number") {
        setProgressionPoints(data.progressionPoints);
      }

      if (data.fanLevel) {
        setFanLevel(data.fanLevel);
      }
    } catch (error) {
      console.error("Unable to load daily check-in status:", error);
    }
  }

  loadCheckInStatus();
}, []);

  return (
    <div className="page">

       {showWelcome && (
        <div
          className="sf-welcome-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sf-welcome-title"
        >
          <section className="sf-welcome-modal">

            <button
              type="button"
              className="sf-welcome-close"
              onClick={() => setShowWelcome(false)}
              aria-label="Close welcome message"
            >
              ×
            </button>


                 <div className="sf-welcome-crown-stage">
                   <div className="sf-welcome-crown-glow" />

                     <Image
                        src="/crown.webp"
                        alt="Golden SportyFanz crown"
                        width={180}
                        height={160}
                        priority
                        className="sf-welcome-crown-image"
                      />

                      <span className="sf-welcome-spark sf-spark-one">✦</span>
                      <span className="sf-welcome-spark sf-spark-two">✧</span>
                      <span className="sf-welcome-spark sf-spark-three">✦</span>
                      <span className="sf-welcome-spark sf-spark-four">✧</span>
                    </div>

                    <span className="sf-welcome-eyebrow">
                      YOUR KINGDOM AWAITS
                    </span>

                    <h2 id="sf-welcome-title">
                      WELCOME TO YOUR PALACE.
                    </h2>

                    <h3>
                     YOUR KINGDOM. YOUR RULES. YOUR WORLD.
                    </h3>

                    <p>
                      You are the ruler here. In this kingdom, you decide
                       what matters. Share your opinions, celebrate your
                       teams, take part in exciting activities and let
                       your passion for sport speak.
                     </p>

                  <div className="sf-welcome-divider" />

                    <strong className="sf-welcome-signature">
                      YOUR PASSION. YOUR PEOPLE. YOUR KINGDOM.
                    </strong>

                   <button
                     type="button"
                     className="sf-welcome-enter"
                     onClick={() => setShowWelcome(false)}
                   >
                    ENTER MY KINGDOM
                     <ArrowRight size={18} />
                   </button>

                   <small>SPORTYFANZ — THE FAN IS KING</small>

                    </section>
                 </div>
                )}
                {/* PAGE HEADER */}
              <div className="page-header">
                <div>
                 <span>WELCOME BACK, {fanName.toUpperCase()}</span>

                   <h1>Your Fan Kingdom</h1>

                  <p>
                    Everything happening in your sports world,
                    all in one place.
                  </p>
                </div>
               </div>

               {/* HOME GRID */}
                <section className="home-grid">

        <div className="home-left-column">

               {/* HOME HERO CAROUSEL */}
               <section
                 className="hero-card"
                 aria-label="Featured SportyFanz content"
                 style={{
                   backgroundImage: `url("${activeHero.image}")`,
                 }}
                >
                <div className="hero-overlay" />

                <div className="hero-content">
                   <h1>{activeHero.title}</h1>
                   {activeHeroSlide !== 0 && (
                     <p>{activeHero.description}</p>
                   )}

                  <Link
                    href={activeHero.href}
                    className="home-hero-button"
                   >
                   {activeHero.actionLabel}
                   <ArrowRight size={16} />
                  </Link>
                </div>

              <div className="home-hero-controls">
               <div className="home-hero-dots">
                 {homeHeroSlides.map((slide, index) => (
                 <button
                    key={slide.id}
                    type="button"
                    aria-label={`Show ${slide.eyebrow} slide`}
                    aria-current={activeHeroSlide === index}
                    className={activeHeroSlide === index ? "active" : ""}
                    onClick={() => setActiveHeroSlide(index)}
                   />
                 ))}
               </div>


                <button
                  type="button"
                  aria-label="Previous featured content"
                  onClick={() => moveHomeHero(-1)}
                >
                 <ChevronLeft size={16} />
                </button>

               <button
                 type="button"
                 aria-label="Next featured content"
                 onClick={() => moveHomeHero(1)}
               >
                <ChevronRight size={16} />
               </button>
              </div>
            </section>

        {/* DAILY FAN CHECK-IN — REGISTERED FANS ONLY */}
        {isAuthenticatedFan && (
        <div className="daily-checkin-card">
          <div className="checkin-heading">
            <div>
              <span>DAILY REWARD</span>
              <h3>Daily Fan Check-in</h3>
            </div>
            <CalendarDays size={22} />
          </div>

          <p>
            Show up every day and earn progression points as you grow
            through the SportyFanz fan levels.
          </p>

          <div className="checkin-reward">
            <strong>+5</strong>
            <span>Progression Points</span>
          </div>

          <button
            type="button"
            className="checkin-button"
            onClick={handleDailyCheckIn}
            disabled={checkInLoading || checkedInToday}
          >
            {checkInLoading
              ? "Checking in..."
              : checkedInToday
                ? "Already Checked In"
                : "Claim Daily Points"}
          </button>

          {checkInMessage && (
            <p className="checkin-message" role="status">
              {checkInMessage}
            </p>
          )}

          <div className="checkin-level">
            <span>Progression balance</span>
            <strong>{progressionPoints.toLocaleString()} pts</strong>
          </div>

          <div className="checkin-level">
            <span>Fan Level</span>
            <strong>{fanLevel.replaceAll("_", " ")}</strong>
          </div>
        </div>

        )}

        {/* LIVE MATCHES */}
        <div className="section-block live-block">
         <div className="section-title">
          <h2>News Update</h2>
          <Link href="/news">
           View All
           <ChevronRight size={14} />
         </Link>
        </div>

       <div className="live-news-panel">
       <div className="live-news-grid">
        {liveNews.map((story) => (
        <Link
          key={story.id}
          href={`/news/article?url=${encodeURIComponent(story.link)}`}
          className="live-news-card"
         >
        <img
          src={story.image!}
          alt={story.seoHeadline?.trim() || story.title}
          loading="lazy"
         />

       <div className="live-news-card-content">
         <span>{story.category || "SPORTS NEWS"}</span>

        <h3>
          {story.seoHeadline?.trim() || story.title}
          </h3>
        </div>
         </Link>
        ))}
       </div>
       </div>
       </div>

        {/* HOMEPAGE TRENDING POLLS */}
        <div
          className="section-block sf-home-trending-polls"
          style={{
            minWidth: 0,
            width: "100%",
            boxSizing: "border-box",
          }}
        >
          <PollFeed
            query="featured=true&limit=3"
            title="Trending Polls"
            emptyMessage="New polls are coming soon. Check back and share your opinion."
            viewAllHref="/participate?tab=polls"
          />
        </div>

        {/* MOBILE SPORTS SELECTOR */}
        <div className="sf-sports-mobile">
        {/* FAN'S SELECTED SPORTS */}
        <div className="sf-your-sports-panel">
          <h2 style={{ margin: "0 0 6px", fontSize: 18 }}>
             Your Sports
          </h2>

         <p style={{ margin: "0 0 16px", color: "#64748b", fontSize: 13 }}>
           Choose a sport to explore its matches.
         </p>

         {sportsLoading ? (
           <p>Loading available sports...</p>
          ) : sportsError ? (
           <p>{sportsError}</p>
          ) : fanSports.length === 0 ? (
           <p>
             No sports are available right now. Please check back soon.
           </p>
          ) : (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
        {fanSports
          .filter(
            (sport) =>
              !["badminton", "formula-1", "athletics"].includes(
                sport.slug
              )
          )
          .map((sport) => {
        const active = selectedSportSlug === sport.slug;

        const icons: Record<string, string> = {
          football: "⚽",
          basketball: "🏀",
          tennis: "🎾",
          cricket: "🏏",
          rugby: "🏉",
          volleyball: "🏐",
          baseball: "⚾",
          badminton: "🏸",
          "formula-1": "🏎️",
          athletics: "🏃",
        };

        return (
          <button
            key={sport.id}
            type="button"
            onClick={() => setSelectedSportSlug(sport.slug)}
            aria-pressed={active}
            className="secondary-button"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              background: active ? "#16a34a" : "#fff",
              color: active ? "#fff" : "#243447",
              border: `1px solid ${active ? "#16a34a" : "#ddd"}`,
              borderRadius: 10,
              padding: "10px 16px",
            }}
          >
            <span>{icons[sport.slug] ?? "🏆"}</span>
            {sport.name}
          </button>
           );
          })}
         </div>
        )}
       </div>

        </div>

        {/* UPCOMING MATCHES */}
        <div className="section-block upcoming-block"
           style={{
             background: "#fff",
             border: "1px solid #e8e8e8",
             borderRadius: 16,
             padding: 20,
             boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
             minWidth: 0,
           }}
          >
          <div className="section-title">
            <h2>
              {fanSports.find(
              (sport) => sport.slug === selectedSportSlug
              )?.name ?? "Sports"} Matches
            </h2>

            <Link
              href={`/matches?sport=${encodeURIComponent(selectedSportSlug)}&date=${encodeURIComponent(selectedDate)}`}
              className="secondary-button"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                textDecoration: "none",
              }}
            >
              View All
            <ChevronRight size={14} />
           </Link>
          </div>

         <div
           style={{
             display: "flex",
             justifyContent: "space-between",
             alignItems: "center",
             gap: 12,
             flexWrap: "wrap",
             marginBottom: 16,
           }}
          >
         <div style={{ display: "flex", gap: 8 }}>
          <button
          style={{
            background: matchDay === "today" ? "#16a34a" : "#fff",
            color: matchDay === "today" ? "#fff" : "#333",
            borderColor: matchDay === "today" ? "#16a34a" : "#ddd",
           }}
            type="button"
            onClick={() => {
              setMatchDay("today");
              setSelectedDate(getLagosDate());
              setShowDatePicker(false);
            }}
            className="secondary-button"
            aria-pressed={matchDay === "today"}
           >
           Today
          </button>

         <button
         style={{
           background: matchDay === "tomorrow" ? "#16a34a" : "#fff",
           color: matchDay === "tomorrow" ? "#fff" : "#333",
           borderColor: matchDay === "tomorrow" ? "#16a34a" : "#ddd",
          }}
           type="button"
           onClick={() => {
            setMatchDay("tomorrow");
            setSelectedDate(getLagosDate(1));
            setShowDatePicker(false);
           }}
        className="secondary-button"
        aria-pressed={matchDay === "tomorrow"}
       >
        Tomorrow
       </button>
      </div>


     <div style={{ position: "relative" }}>
      <button
       type="button"
       onClick={() => setShowDatePicker((visible) => !visible)}
       className="secondary-button"
       aria-label="Choose match date"
       aria-expanded={showDatePicker}
     >
    <CalendarDays size={18} />
  </button>

  {showDatePicker && (
    <div
      style={{
        position: "absolute",
        right: 0,
        top: "calc(100% + 8px)",
        zIndex: 50,
        padding: 12,
        border: "1px solid #e5e5e5",
        borderRadius: 12,
        background: "#fff",
        boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
      }}
    >
      <input
        type="date"
        autoFocus
        value={selectedDate}
        onChange={(event) => {
          if (event.target.value) {
            setSelectedDate(event.target.value);
            setMatchDay("custom");
            setShowDatePicker(false);
          }
        }}
        aria-label="Choose match date"
        style={{
          border: "none",
          outline: "none",
          padding: 4,
          background: "transparent",
          color: "#222",
          fontSize: 14,
          }}
         />
        </div>
        )}
       </div>

         </div>

          <div className="upcoming-list">
            {matchesLoading ? (
              <p>Loading upcoming matches...</p>
            ) : matchesError ? (
              <p>{matchesError}</p>
            ) : upcomingMatches.length === 0 ? (
              <p>
                {selectedDate
                  ? `No ${selectedSportSlug} fixtures scheduled for this date.`
                  : `No ${selectedSportSlug} fixtures scheduled for today or tomorrow.`}
              </p>
            ) : (
              upcomingMatches.slice(0, 10).map((match) => {
                const isLive =
                  match.status === "LIVE" ||
                  match.status === "HALF_TIME";

                const isFinished =
                  match.status === "FINISHED" ||
                  match.status === "FT";

                const hasScore =
                  match.homeScore !== null &&
                  match.awayScore !== null;

                const kickoff = new Date(match.scheduledAt);

                const kickoffTime = kickoff.toLocaleString("en-NG", {
                   timeZone: "Africa/Lagos",
                   weekday: "short",
                   month: "short",
                   day: "numeric",
                   hour: "numeric",
                   minute: "2-digit",
                   hour12: true,
                });
               const displayedKickoff = match.kickoffTimeConfirmed === false
                 ? `${kickoff.toLocaleDateString("en-NG", {
                 timeZone: "Africa/Lagos",
                 weekday: "short",
                 month: "short",
                 day: "numeric",
                 })} · Time TBC`
                 : kickoffTime;

                return (
                  <Link
                   href={`/live?sport=${encodeURIComponent(selectedSportSlug)}&fixtureId=${match.fixtureId}&date=${encodeURIComponent(selectedDate)}`}
                   className="upcoming-card"
                   key={`${selectedSportSlug}-${match.id}`}
                   style={{
                     display: "block",
                     color: "inherit",
                     textDecoration: "none",
                     cursor: "pointer",
                    }}
                    >
                    <div
                      style={{
                        width: "100%",
                        display: "flex",
                        flexDirection: "column",
                        gap: 12,
                      }}
                    >
                      <small
                        style={{
                          fontWeight: 700,
                          textTransform: "uppercase",
                          letterSpacing: "0.04em",
                        }}
                      >
                        {match.competition}
                      </small>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "minmax(0, 1fr) auto",
                          alignItems: "center",
                          gap: 12,
                        }}
                      >
                        <div style={{ display: "grid", gap: 12 }}>
                          {[
                            {
                              name: match.homeTeam,
                              logo: match.homeTeamLogo,
                            },
                            {
                              name: match.awayTeam,
                              logo: match.awayTeamLogo,
                            },
                          ].map((team, index) => (
                            <div
                              key={`${match.id}-${index}`}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 10,
                                minWidth: 0,
                              }}
                            >
                              {team.logo ? (
                                <img
                                  src={team.logo}
                                  alt=""
                                  loading="lazy"
                                  style={{
                                    width: 24,
                                    height: 24,
                                    objectFit: "contain",
                                    flexShrink: 0,
                                  }}
                                />
                              ) : (
                                <div
                                  className="team-badge"
                                  style={{ flexShrink: 0 }}
                                >
                                  {team.name.slice(0, 2).toUpperCase()}
                                </div>
                              )}

                              <strong
                                style={{
                                  fontSize: 12,
                                  fontWeight: 700,
                                  lineHeight: 1.4,
                                  overflowWrap: "anywhere",
                                }}
                              >
                                {team.name}
                              </strong>
                            </div>
                          ))}
                        </div>

                        <div
                          style={{
                            display: "grid",
                            justifyItems: "end",
                            gap: 12,
                            fontWeight: 700,
                            fontSize: 16,
                          }}
                        >
                          <span>
                            {hasScore ? match.homeScore : "—"}
                          </span>
                          <span>
                            {hasScore ? match.awayScore : "—"}
                          </span>
                        </div>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <small>
                          {isLive
                            ? `${match.elapsed ?? 0}′ · ${match.status === "HALF_TIME" ? "Half-time" : "LIVE"}`
                            : isFinished
                              ? "Full-time"
                              : displayedKickoff}
                        </small>

                      <small
                       style={{
                        fontWeight: 700,
                        color: isLive
                        ? "#d93025"
                        : isFinished
                        ? "#188038"
                        : "inherit",
                       }}
                      >
                       {isLive
                         ? "LIVE"
                         : isFinished
                         ? "FT"
                         : match.status === "POSTPONED"
                         ? "Postponed"
                         : match.status === "CANCELLED"
                         ? "Cancelled"
                         : match.status === "SCHEDULED"
                         ? "Upcoming"
                         : match.status}
                       </small>

                      </div>
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </div>

        </div> {/* END HOME LEFT COLUMN */}

        {/* RIGHT COLUMN */}
        <div className="home-right-column">

          {/* FEATURED SPORTYFANZ TRIVIA CHALLENGE */}
          <div className="challenge-card sf-featured-trivia">
            <div className="challenge-icon">
              <Crown size={25} />
            </div>

            <div>
              <span>SPORTYFANZ TRIVIA CHALLENGE</span>

              <strong>
                Think You Know Sports?
              </strong>

              <small>
                Test your knowledge and answer exciting questions
                {isAuthenticatedFan
                  ? " to earn Fan Points."
                  : "."}
              </small>
            </div>

            <Link href="/participate?tab=trivia">
              Play Trivia
            </Link>
          </div>

          {/* TRENDING ROOMS */}
          <div className="white-panel trending-rooms">

            <div className="panel-title">
              <h3>Trending in Fan Rooms</h3>

              <Link href="/fanroom">
                View All
                <ChevronRight size={13} />
              </Link>
            </div>

            {[
              ["Arsenal Fans", "5.2K fans", "🔥"],
              ["Football Fans", "3.8K fans", "⚽"],
              ["Premier League", "2.9K fans", "🏆"],
            ].map((room) => (

              <Link
                href="/fanroom"
                className="room-row"
                key={room[0]}
              >
                <div className="room-icon">
                  {room[2]}
                </div>

                <div>
                  <strong>{room[0]}</strong>
                  <span>{room[1]}</span>
                </div>

                <ChevronRight size={15} />
              </Link>

            ))}

          </div>

<div className="sf-sports-desktop">
        {/* FAN'S SELECTED SPORTS */}
        <div className="sf-your-sports-panel">
          <h2 style={{ margin: "0 0 6px", fontSize: 18 }}>
             Your Sports
          </h2>

         <p style={{ margin: "0 0 16px", color: "#64748b", fontSize: 13 }}>
           Choose a sport to explore its matches.
         </p>

         {sportsLoading ? (
           <p>Loading available sports...</p>
          ) : sportsError ? (
           <p>{sportsError}</p>
          ) : fanSports.length === 0 ? (
           <p>
             No sports are available right now. Please check back soon.
           </p>
          ) : (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
        {fanSports
          .filter(
            (sport) =>
              !["badminton", "formula-1", "athletics"].includes(
                sport.slug
              )
          )
          .map((sport) => {
        const active = selectedSportSlug === sport.slug;

        const icons: Record<string, string> = {
          football: "⚽",
          basketball: "🏀",
          tennis: "🎾",
          cricket: "🏏",
          rugby: "🏉",
          volleyball: "🏐",
          baseball: "⚾",
          badminton: "🏸",
          "formula-1": "🏎️",
          athletics: "🏃",
        };

        return (
          <button
            key={sport.id}
            type="button"
            onClick={() => setSelectedSportSlug(sport.slug)}
            aria-pressed={active}
            className="secondary-button"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              background: active ? "#16a34a" : "#fff",
              color: active ? "#fff" : "#243447",
              border: `1px solid ${active ? "#16a34a" : "#ddd"}`,
              borderRadius: 10,
              padding: "10px 16px",
            }}
          >
            <span>{icons[sport.slug] ?? "🏆"}</span>
            {sport.name}
          </button>
           );
          })}
         </div>
        )}
       </div>

</div>

        {/* FAN ROOM PROMO AND ORIGINAL SPORTYFANZ ADVERT */}
        <div className="sf-home-promo-stack">
          <div className="sf-home-advert">
            <img
              src="/anticipateCard.jpg"
              alt="SportyFanz Anticipate — Guess What's Coming? Stay Tuned"
              loading="lazy"
            />
          </div>

        <div className="promo-card">

          <div className="promo-image">
            <span>FAN</span>
          </div>

          <div className="promo-content">

            <span>FAN ROOM</span>

            <h3>
              Join the conversation.
            </h3>

            <p>
              {isAuthenticatedFan
                ? "Discuss matches, predictions and rewards with fans."
                : "Discuss matches and predictions with fellow fans."}
            </p>

            <Link href="/fanroom">
              Enter Fan Room
              <ArrowRight size={14} />
            </Link>

          </div>
        </div>
        </div>
        </div> {/* END HOME RIGHT COLUMN */}

      </section>
    </div>
  );
}
