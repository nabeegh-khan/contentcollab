// The operations page (D31): what kubectl would show, as cards that refresh every 5 s, for an operator.
import FunctionCard from "./FunctionCard.jsx";
import DatabaseCard from "./DatabaseCard.jsx";
import { useEffect, useState } from "react";
import { ApiError } from "../api/client.js";
import { getOps } from "./api.js";
import {
  AlertsCard,
  ContainersCard,
  EventsCard,
  HpaCard,
  LogsCard,
  NodesCard,
  QueueCard,
  StorageCard,
  TrafficCard,
} from "./cards.jsx";
import DrillCard from "./DrillCard.jsx";
import { databaseDrill } from "./drillTarget.js";
import GrafanaEmbed from "./GrafanaEmbed.jsx";
import HealthSummary from "./HealthSummary.jsx";
import SeriesCard from "./SeriesCard.jsx";
import SessionsCard from "./SessionsCard.jsx";
import WorkloadsCard from "./WorkloadsCard.jsx";
import { agoText } from "./format.js";

const REFRESH_MS = 5000;
const TICK_MS = 1000;
const STALE_MS = 15000;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;

const REFUSED = {
  [FORBIDDEN]: "This page is for operators",
  [UNAUTHORIZED]: "Your session has ended. Sign out and sign in again.",
};

// Only http and https addresses become links (the address is the operator's setting, but a link is a click)
const isWebAddress = (value) => /^https?:\/\//i.test(String(value ?? ""));

export default function OpsPage({ token }) {
  const [data, setData] = useState(null);
  const [lastOkAt, setLastOkAt] = useState(null);
  const [refused, setRefused] = useState(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // The loop's state is local to one run of the effect, so a new token starts a clean loop and
  // the old one ends, even if its request is still out
  useEffect(() => {
    let alive = true;
    let inFlight = false;
    let timer = null;

    async function load() {
      if (!alive || inFlight || document.hidden) return;
      inFlight = true;
      let refusedNow = false;
      try {
        const snapshot = await getOps(token);
        if (!alive) return;
        setData(snapshot);
        setLastOkAt(Date.now());
        setFailed(false);
      } catch (error) {
        if (!alive) return;
        if (error instanceof ApiError && REFUSED[error.status]) {
          refusedNow = true;
          alive = false;
          setRefused(REFUSED[error.status]);
        } else {
          setFailed(true);
        }
      } finally {
        inFlight = false;
        if (alive) {
          setNow(Date.now());
          // The next request only after this one ended, so two are never out at once
          if (!refusedNow && !document.hidden) timer = setTimeout(load, REFRESH_MS);
        }
      }
    }

    const onVisible = () => {
      clearTimeout(timer);
      if (!document.hidden) {
        setNow(Date.now());
        load();
      }
    };
    load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token]);

  // A clock for "updated 3 s ago" and the stale banner
  useEffect(() => {
    let tick;
    const run = () => {
      setNow(Date.now());
      tick = setTimeout(run, TICK_MS);
    };
    tick = setTimeout(run, TICK_MS);
    return () => clearTimeout(tick);
  }, []);

  if (refused) {
    return (
      <section className="ops">
        <h1>Operations</h1>
        <p role="alert" className="ops-big">
          {refused}
        </p>
      </section>
    );
  }

  const age = lastOkAt === null ? null : now - lastOkAt;
  const stale = age !== null && age > STALE_MS;
  return (
    <section className="ops">
      <header className="ops-head">
        <h1>Operations</h1>
        <p>{age === null ? "Loading..." : `Updated ${agoText(age)}`}</p>
      </header>
      {(stale || (failed && !data)) && (
        <p role="alert" className="ops-banner">
          {data
            ? "The data on screen is older than 15 seconds: the operations route is not answering."
            : "The operations route is not answering."}
        </p>
      )}
      {data && (
        <>
          {/* What is said first on this page: is the system healthy (D35) */}
          <HealthSummary data={data} />
          {/* One bar under the heading holds every action of the demo; its question and result stay beside it */}
          <DrillCard
            token={token}
            nextAllowedAt={data.drills?.nextAllowedAt ?? null}
            database={databaseDrill(data.containers)}
          >
            {isWebAddress(data.links?.grafana) && (
              <a
                className="ops-action ops-link"
                href={data.links.grafana}
                target="_blank"
                rel="noreferrer"
              >
                Open Grafana for the details
              </a>
            )}
          </DrillCard>
          <div className="ops-grid">
            {/* What kubectl get shows, in words (D44): first card, full width, before Containers */}
            <WorkloadsCard data={data} />
            {/* Most to least important for the talk, two cards a row. Containers stays beside Recent events so
                the restart drill shows without scrolling; the PostgreSQL card sits beside Storage, the data row. */}
            <ContainersCard data={data} />
            <EventsCard data={data} />
            <DatabaseCard data={data} />
            <StorageCard data={data} />
            <HpaCard data={data} />
            <NodesCard data={data} />
            <LogsCard data={data} />
            <TrafficCard data={data} />
            <FunctionCard data={data} />
            <AlertsCard data={data} />
            <QueueCard data={data} />
            <SeriesCard token={token} />
            <SessionsCard token={token} />
          </div>
          {/* The dashboard itself, under the charts (D37) */}
          <GrafanaEmbed link={data.links?.grafana} />
        </>
      )}
    </section>
  );
}
