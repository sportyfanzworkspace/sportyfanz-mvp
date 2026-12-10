"use client";

import { apiFetch } from "@/lib/api";

import {
  notifyPollVoteChanged,
  subscribeToPollChanges,
} from "@/lib/poll-synchronisation";

import PollCard, {
  type PublicPoll,
} from "@/components/polls/poll-card";
import { getGuestFan } from "@/lib/guest-fan";


import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bell,
  Gift,
  MoreHorizontal,
  Users,
} from "lucide-react";

type FanMessage = {
  id: number;
  message: string;
  createdAt: string;
  userId: number | null;
  username: string;
  avatarUrl: string | null;
  isEdited: boolean;
};

type FanRoom = {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  status: string;
  memberCount: number;
  isJoined: boolean;
  messages: FanMessage[];
};

type FanPoll = PublicPoll;

type PollsResponse = {
  balance: number | null;
  totalPoints: number | null;
  polls: FanPoll[];
};

type TopFan = {
  id: number;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  totalPoints: number;
  fanLevel: string;
  rank: number;
};

export default function FanHubPage() {
  const [rooms, setRooms] = useState<FanRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [roomTab, setRoomTab] = useState("Chat");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pollsData, setPollsData] = useState<PollsResponse | null>(null);
  const [pollsLoading, setPollsLoading] = useState(false);
  const [votingPollId, setVotingPollId] = useState<number | null>(null);
  const [selectedPollOptions, setSelectedPollOptions] =
    useState<Record<number, number>>({});

  const pollVoteLock = useRef(false);
  const pollLoadLock = useRef(false);
  const pollRequestVersion = useRef(0);
  const pollIdentityVersion = useRef(0);
  const pollRefreshPending = useRef(false);
  const pollTabActive = useRef(false);
  const [pollMessage, setPollMessage] = useState("");
  const [pollError, setPollError] = useState("");
  const [topFans, setTopFans] = useState<TopFan[]>([]);
  const [topFansLoading, setTopFansLoading] = useState(true);
  const [topFansError, setTopFansError] = useState("");

  const formatPoints = (points: number) =>
    new Intl.NumberFormat("en-US").format(points);

   const loadRooms = useCallback(async () => {
     try {
       setError("");

      const response = await apiFetch("/api/fanrooms", {
        cache: "no-store",
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to load Fan Rooms.");
      }

      const loadedRooms: FanRoom[] = data.rooms ?? [];

      setRooms(loadedRooms);

      setSelectedRoomId((currentId) => {
        if (currentId !== null && loadedRooms.some((room) => room.id === currentId)) {
          return currentId;
        }
        return loadedRooms[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Fan Rooms.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const loadTopFans = useCallback(async () => {
  try {
    setTopFansLoading(true);
    setTopFansError("");

    const response = await apiFetch("/api/fanrooms/top-fans", {
      cache: "no-store",
    });
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Failed to load Top Fans.");
    }

    setTopFans(result.fans ?? []);
  } catch (err) {
    setTopFansError(
      err instanceof Error ? err.message : "Failed to load Top Fans."
    );
  } finally {
    setTopFansLoading(false);
  }
}, []);

useEffect(() => {
  void loadTopFans();
}, [loadTopFans]);

const loadPolls = useCallback(
  async function refreshPolls(
    afterVote = false,
    background = false
  ) {
    if (!pollTabActive.current) return;

    if (
      pollLoadLock.current ||
      (pollVoteLock.current && !afterVote)
    ) {
      pollRefreshPending.current = true;
      return;
    }

    pollLoadLock.current = true;
    pollRefreshPending.current = false;

    const version = ++pollRequestVersion.current;

    const isCurrent = () =>
      pollTabActive.current &&
      version === pollRequestVersion.current;

    try {
      if (!background) {
        setPollsLoading(true);
        setPollError("");
      }

      const response = await apiFetch("/api/polls", {
        cache: "no-store",
      });

      const result = await response.json();

      if (!isCurrent()) return;

      if (
        !response.ok ||
        result.success !== true ||
        !Array.isArray(result.polls)
      ) {
        throw new Error(
          result.error || "Failed to load polls."
        );
      }

      setPollError("");
      setPollsData(result as PollsResponse);
    } catch (err) {
      if (isCurrent() && !background) {
        setPollError(
          err instanceof Error
            ? err.message
            : "Failed to load polls."
        );
      }
    } finally {
      if (isCurrent()) {
        pollLoadLock.current = false;
        setPollsLoading(false);

        if (
          pollRefreshPending.current &&
          !pollVoteLock.current
        ) {
          void refreshPolls(false, true);
        }
      }
    }
  },
  []
);

useEffect(() => {
  if (roomTab !== "Polls") return;

  pollTabActive.current = true;

  void loadPolls();

  const unsubscribe = subscribeToPollChanges(
    async reason => {
      await loadPolls(false, reason !== "auth");
    },
    () => {
      pollIdentityVersion.current += 1;
      pollRequestVersion.current += 1;
      pollLoadLock.current = false;
      pollRefreshPending.current = true;

      setPollsData(null);
      setSelectedPollOptions({});
      setPollMessage("");
      setPollError("");
      setPollsLoading(true);
    }
  );

  return () => {
    pollTabActive.current = false;
    pollIdentityVersion.current += 1;
    pollRequestVersion.current += 1;
    pollLoadLock.current = false;
    pollRefreshPending.current = false;

    setPollsData(null);
    setPollMessage("");
    setSelectedPollOptions({});

    unsubscribe();
  };
}, [roomTab, loadPolls]);

const handlePollVote = async (
  pollId: number,
  optionId: number
) => {
  if (
    pollVoteLock.current ||
    pollLoadLock.current ||
    !pollTabActive.current ||
    votingPollId !== null ||
    pollsLoading ||
    Boolean(pollError)
  ) {
    return;
  }

  const poll = pollsData?.polls.find(
    item => item.id === pollId
  );

  if (
    !poll ||
    !poll.isOpen ||
    poll.myVote !== null ||
    !poll.options.some(
      option => option.id === optionId
    )
  ) {
    return;
  }

  if (poll.endsAt) {
    const deadline = Date.parse(poll.endsAt);

    if (
      !Number.isFinite(deadline) ||
      deadline <= Date.now()
    ) {
      return;
    }
  }

  pollVoteLock.current = true;

  const identity = pollIdentityVersion.current;

  const isCurrent = () =>
    pollTabActive.current &&
    identity === pollIdentityVersion.current;

  setVotingPollId(pollId);
  setPollError("");
  setPollMessage("");

  try {
    const response = await apiFetch("/api/polls/vote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pollId, optionId }),
    });

    const result = await response.json();

    if (response.ok && result.success === true) {
      notifyPollVoteChanged();
    }

    if (!isCurrent()) return;

    if (!response.ok || result.success !== true) {
      if (response.status === 409) {
        await loadPolls(true, true);
      }

      throw new Error(
        result.error || "Unable to submit your vote."
      );
    }

    const confirmedRegisteredFan =
      result.isGuestVote !== true &&
      typeof result.balance === "number" &&
      Number.isFinite(result.balance);

    if (confirmedRegisteredFan) {
      setPollMessage(
        `Your vote has been recorded successfully! You earned ${formatPoints(
          result.pointsEarned ?? 0
        )} Fan Points.`
      );
    } else {
      setPollMessage(
        "Your vote has been recorded successfully!"
      );
    }

    setPollsData(previous => {
      if (!previous) return previous;

      return {
        ...previous,
        balance: confirmedRegisteredFan
          ? result.balance
          : null,
        totalPoints: confirmedRegisteredFan
          ? result.totalPoints ?? previous.totalPoints
          : null,
        polls: previous.polls.map(item =>
          item.id === pollId
            ? {
                ...item,
                myVote: { optionId },
              }
            : item
        ),
      };
    });

    setSelectedPollOptions(previous => {
      const next = { ...previous };
      delete next[pollId];
      return next;
    });

    await loadPolls(true, true);
  } catch (err) {
    if (isCurrent()) {
      setPollError(
        err instanceof Error
          ? err.message
          : "Unable to submit your vote."
      );
    }
  } finally {
    pollVoteLock.current = false;
    setVotingPollId(null);

    if (pollRefreshPending.current) {
      void loadPolls(false, true);
    }
  }
};

  const selectedRoom =
    rooms.find((room) => room.id === selectedRoomId) ?? null;

  const sendMessage = async () => {
    const text = message.trim();

    if (!selectedRoom || !text || sending) return;

    setSending(true);
    setError("");
    setNotice("");

    try {
      const response = await apiFetch("/api/fanrooms/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: selectedRoom.id,
          message: text,
          ...getGuestFan(),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to send your message.");
      }

      const newMessage: FanMessage = data.message;

      setRooms((currentRooms) =>
        currentRooms.map((room) =>
          room.id === selectedRoom.id
            ? { ...room, messages: [...room.messages, newMessage] }
            : room
        )
      );

      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send your message.");
    } finally {
      setSending(false);
    }
  };

  const formatTime = (value: string) => {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "";

    return date.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <span>COMMUNITY</span>
          <h1>Fan Room</h1>
          <p>Your space to react, discuss and connect with fellow fans.</p>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ marginBottom: 16 }}>
          {error}
          <button
            type="button"
            onClick={() => setError("")}
            style={{ marginLeft: 12 }}
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <p role="status" style={{ marginBottom: 16 }}>
          {notice}
        </p>
      )}

      {loading ? (
        <div className="white-panel" role="status">
          Loading Fan Rooms...
        </div>
      ) : rooms.length === 0 ? (
        <div className="white-panel">
          <h3>No active Fan Rooms yet</h3>
          <p>Check back when a room becomes available.</p>
          <button type="button" onClick={() => void loadRooms()}>
            Refresh
          </button>
        </div>
      ) : (
        <div className="fan-room-layout">
          <div className="fan-chat-card">
            <div className="fan-room-header">
              <div className="room-title">
                <div className="room-team-icons">
                  <span className="arsenal">
                    {(selectedRoom?.name ?? "F").charAt(0).toUpperCase()}
                  </span>
                  <span className="chelsea">
                    <Users size={16} />
                  </span>
                </div>

                <div>
                  <strong>{selectedRoom?.name}</strong>
                  <span>
                    {selectedRoom?.memberCount ?? 0} Fans • Fan Discussion
                  </span>
                </div>
              </div>

              <div className="room-actions">
                <button
                  type="button"
                  title="Refresh rooms and messages"
                  aria-label="Refresh rooms and messages"
                  onClick={() => void loadRooms()}
                >
                  <Bell size={17} />
                </button>


                <button
                  type="button"
                  title="Room details"
                  aria-label="Room details"
                  onClick={() =>
                    setNotice(
                      selectedRoom?.description || "No room description available."
                    )
                  }
                >
                  <MoreHorizontal size={17} />
                </button>
              </div>
            </div>

            <div className="room-tabs">
              {["Chat", "Polls", "Challenges"].map((tab) => (
                <button
                  type="button"
                  key={tab}
                  className={roomTab === tab ? "active" : ""}
                  onClick={() => setRoomTab(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>

            {roomTab === "Chat" ? (
              <>
                <div className="chat-body">
                  {selectedRoom?.messages.length ? (
                    selectedRoom.messages.map((msg) => (
                      <div className="chat-message" key={msg.id}>
                        <div className="sf-avatar">
                          {msg.avatarUrl ? (
                            <img
                              src={msg.avatarUrl}
                              alt=""
                              style={{
                                width: "100%",
                                height: "100%",
                                borderRadius: "50%",
                                objectFit: "cover",
                              }}
                            />
                          ) : (
                            msg.username.charAt(0).toUpperCase()
                          )}
                        </div>

                        <div className="chat-message-content">
                          <div>
                            <strong>{msg.username}</strong>
                            <span>
                              {formatTime(msg.createdAt)}
                              {msg.isEdited ? " · edited" : ""}
                            </span>
                          </div>
                          <p>{msg.message}</p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p style={{ padding: 20 }}>
                      No messages yet. Be the first to start the conversation!
                    </p>
                  )}
                </div>

                <form
                  className="chat-input"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void sendMessage();
                  }}
                >
                  <input
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    placeholder="Type a message..."
                    maxLength={1000}
                    disabled={!selectedRoom || sending}
                  />

                  <button
                    type="submit"
                    aria-label="Send message"
                    disabled={
                      !selectedRoom ||
                      !message.trim() ||
                      sending
                    }
                  >
                    <ArrowRight size={17} />
                  </button>
                </form>
              </>
            ) : (
              <div className="chat-body">

             {roomTab === "Polls" ? (
              <div style={{ padding: 16 }}>
               {pollError && (
                 <p role="alert" style={{ marginBottom: 12 }}>
                   {pollError}
                 </p>
               )}

               {pollMessage && (
                  <p role="status" style={{ marginBottom: 12 }}>
                 {pollMessage}
               </p>
               )}

            {pollsLoading && !pollsData ? (
               <p role="status">Loading fan polls...</p>
              ) : !pollsData || pollsData.polls.length === 0 ? (
            <div>
               <h3>No active polls yet</h3>
                <p>
                 Platform-wide polls will appear here when they are available.
                </p>
               <button type="button" onClick={() => void loadPolls()}>
                  Refresh polls
               </button>
             </div>
             ) : (
              <>
              {pollsData.polls.map((poll) => (
                <PollCard
                  key={poll.id}
                  poll={poll}
                  selectedOptionId={
                    selectedPollOptions[poll.id] ?? null
                  }
                  submitting={votingPollId === poll.id}
                  isGuest={
                    pollsLoading ||
                    Boolean(pollError) ||
                    typeof pollsData.balance !== "number" ||
                    !Number.isFinite(pollsData.balance)
                  }
                  disabled={
                    votingPollId !== null ||
                    pollsLoading ||
                    Boolean(pollError)
                  }
                  onSelect={(optionId) => {
                    setSelectedPollOptions(previous => ({
                      ...previous,
                      [poll.id]: optionId,
                    }));
                  }}
                  onSubmit={async () => {
                    const optionId =
                      selectedPollOptions[poll.id];

                    if (optionId === undefined) {
                      return;
                    }

                    await handlePollVote(
                      poll.id,
                      optionId
                    );
                  }}
                />
              ))}

           <button
             type="button"
             onClick={() => void loadPolls()}
             disabled={pollsLoading || votingPollId !== null}
            >
               {pollsLoading ? "Refreshing..." : "Refresh polls"}
             </button>
               </>
               )}
              </div>
               ) : (
                 <p>Fan Room challenges will appear here when connected.</p>
               )}

              </div>
            )}
          </div>

          <aside>
            <div className="white-panel">
              <div className="panel-title">
                <h3>Available Fan Rooms</h3>
              </div>

              {rooms.map((room) => (
                <button
                  type="button"
                  key={room.id}
                  onClick={() => {
                    setSelectedRoomId(room.id);
                    setRoomTab("Chat");
                    setError("");
                    setNotice("");
                  }}
                  aria-pressed={selectedRoomId === room.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    padding: "12px 16px",
                    textAlign: "left",
                    border: 0,
                    cursor: "pointer",
                    background:
                      selectedRoomId === room.id ? "#fff6d8" : "transparent",
                  }}
                >
                  <div className="sf-avatar small">
                    {room.name.charAt(0).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong style={{ display: "block" }}>{room.name}</strong>
                    <span>
                      {room.memberCount} fans
                    </span>
                  </div>
                </button>
              ))}

            </div>
             <div id="leaderboard" className="white-panel top-fans-panel">
               <div className="panel-title">
                 <h3>Top Fans</h3>
                 <span>Leaderboard</span>
              </div>

             {topFansLoading ? (
               <p className="top-fans-message">Loading Top Fans...</p>
              ) : topFansError ? (
            <div className="top-fans-message">
              <p>{topFansError}</p>
             <button type="button" onClick={() => void loadTopFans()}>
               Try again
            </button>
           </div>
           ) : topFans.length === 0 ? (
            <p className="top-fans-message">No fan rankings available yet.</p>
           ) : (
         <div className="top-fans-list">
           {topFans.map((fan) => (
         <div className="top-fan-row" key={fan.id}>

          {fan.avatarUrl ? (
            <img
              className="top-fan-avatar"
              src={fan.avatarUrl}
              alt=""
            />
           ) : (
            <div className="top-fan-avatar top-fan-avatar-fallback">
              {fan.name.charAt(0).toUpperCase()}
            </div>
           )}

           <div className="top-fan-details">
              <strong>{fan.name}</strong>
              <span>{fan.fanLevel.replace(/_/g, " ")}</span>
            </div>

            <strong className="top-fan-points">
              {formatPoints(fan.totalPoints)}
             </strong>
           </div>
               ))}
             </div>
             )}
           </div>
            <div className="room-reward-card">
              <Gift size={28} />
              <span>Fan Room Reward</span>
              <strong>Earn +50 pts</strong>
              <p>
                Participate in this room to increase your Fan Score.
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
