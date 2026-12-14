import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  TICKET_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  ticketsApi,
  type SupportTicket,
  type TicketStatus,
} from "../api/tickets.api";
import { Icon } from "../components/Icon";
import common from "../features/student/common.module.css";
import s from "../features/student/pages/TicketsPage.module.css";

type FilterStatus = "PENDIENTE" | "EN_PROCESO" | "RESUELTO" | "CERRADO" | "TODOS";

const FILTER_TABS: { key: FilterStatus; label: string }[] = [
  { key: "PENDIENTE", label: "Pendientes" },
  { key: "EN_PROCESO", label: "En proceso" },
  { key: "RESUELTO", label: "Resueltos" },
  { key: "CERRADO", label: "Cerrados" },
  { key: "TODOS", label: "Todos" },
];

const STATUS_CHIP: Record<TicketStatus, string> = {
  PENDIENTE: common.chipWarn,
  EN_PROCESO: common.chipInfo,
  RESUELTO: common.chipOk,
  CERRADO: common.chipMuted,
};

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminTicketsPage() {
  const [filter, setFilter] = useState<FilterStatus>("PENDIENTE");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [openTicketId, setOpenTicketId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyStatus, setReplyStatus] = useState<TicketStatus>("RESUELTO");
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async (status: FilterStatus) => {
    setLoading(true);
    setError(null);
    try {
      const data = await ticketsApi.listAdminTickets(status);
      setTickets(data.tickets);
      setPendingCount(data.pendingCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los tickets.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    ticketsApi
      .listAdminTickets(filter)
      .then((data) => {
        if (!cancelled) {
          setTickets(data.tickets);
          setPendingCount(data.pendingCount);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "No se pudieron cargar los tickets.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter]);

  async function handleReply(ticketId: number, e: FormEvent) {
    e.preventDefault();
    if (!replyText.trim()) return;
    setBusyId(ticketId);
    try {
      await ticketsApi.replyAsAdmin(ticketId, { body: replyText, status: replyStatus });
      setReplyText("");
      await load(filter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar la respuesta.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleStatusChange(ticketId: number, status: TicketStatus) {
    setBusyId(ticketId);
    try {
      await ticketsApi.updateStatusAsAdmin(ticketId, status);
      await load(filter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el estado.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={common.page}>
      <header className={common.pageHeader}>
        <div>
          <h1 className={common.title}>Tickets pendientes</h1>
          <p className={common.subtitle}>Consultas y reclamos elevados por alumnos</p>
        </div>
        <span className={`${common.chip} ${pendingCount > 0 ? common.chipWarn : common.chipOk}`}>
          {pendingCount} {pendingCount === 1 ? "pendiente" : "pendientes"}
        </span>
      </header>

      <div className={s.tabs} role="tablist" aria-label="Filtrar tickets por estado">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={filter === tab.key}
            className={`${common.btn} ${common.btnGhost} ${filter === tab.key ? s.tabActive : ""}`}
            onClick={() => {
              if (tab.key !== filter) {
                setLoading(true);
                setError(null);
                setFilter(tab.key);
                setOpenTicketId(null);
              }
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && <div className={`${common.card} ${common.empty}`}>Cargando tickets…</div>}
      {error && (
        <div className={`${common.card} ${common.empty}`} role="alert">
          <p>{error}</p>
          <button type="button" className={`${common.btn} ${common.btnPrimary}`} onClick={() => void load(filter)}>
            Reintentar
          </button>
        </div>
      )}

      {!loading && !error && tickets.length === 0 && (
        <div className={`${common.card} ${common.empty}`}>
          No hay tickets en estado "{FILTER_TABS.find((t) => t.key === filter)?.label}".
        </div>
      )}

      <section className={s.ticketList}>
        {tickets.map((ticket) => {
          const isOpen = openTicketId === ticket.ticketId;
          const isBusy = busyId === ticket.ticketId;

          return (
            <article key={ticket.ticketId} className={`${common.card} ${s.ticketCard}`}>
              <button
                type="button"
                className={s.ticketSummary}
                aria-expanded={isOpen}
                onClick={() => {
                  setOpenTicketId(isOpen ? null : ticket.ticketId);
                  setReplyText("");
                  setReplyStatus(ticket.status === "PENDIENTE" ? "EN_PROCESO" : "RESUELTO");
                }}
              >
                <div className={s.ticketMain}>
                  <strong>
                    #{ticket.ticketId} · {ticket.subject}
                  </strong>
                  <div className={s.ticketMeta}>
                    <span>
                      {ticket.student.fullName} (DNI {ticket.student.dni}
                      {ticket.student.legajo ? ` · Legajo ${ticket.student.legajo}` : ""})
                    </span>
                    <span>·</span>
                    <span>{TICKET_CATEGORY_LABELS[ticket.category]}</span>
                    <span>·</span>
                    <span>{formatDateTime(ticket.updatedAt)}</span>
                  </div>
                </div>
                <div className={s.ticketRight}>
                  <span className={`${common.chip} ${STATUS_CHIP[ticket.status]}`}>
                    {TICKET_STATUS_LABELS[ticket.status]}
                  </span>
                  <Icon name="chevronRight" size={18} />
                </div>
              </button>

              {isOpen && (
                <div className={s.ticketBody}>
                  <p className={s.description}>{ticket.description}</p>

                  {ticket.messages.length > 0 && (
                    <div className={s.thread}>
                      {ticket.messages.map((msg) => (
                        <div
                          key={msg.messageId}
                          className={`${s.message} ${msg.authorRole === "ADMINISTRADOR" ? s.messageAdmin : ""}`}
                        >
                          <div className={s.messageHead}>
                            <strong>
                              {msg.authorName} ({msg.authorRole === "ADMINISTRADOR" ? "Administración" : "Alumno"})
                            </strong>
                            <span>{formatDateTime(msg.createdAt)}</span>
                          </div>
                          <p className={s.messageBody}>{msg.body}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <form className={s.replyForm} onSubmit={(e) => void handleReply(ticket.ticketId, e)}>
                    <textarea
                      className={`${common.field} ${s.textarea}`}
                      placeholder="Escribí una respuesta para el alumno..."
                      minLength={2}
                      maxLength={2000}
                      required
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                    />
                    <div className={s.adminControls}>
                      <label className={s.ticketMeta}>
                        <span>Al responder, marcar como:</span>
                        <select
                          className={common.field}
                          value={replyStatus}
                          onChange={(e) => setReplyStatus(e.target.value as TicketStatus)}
                        >
                          <option value="EN_PROCESO">En proceso</option>
                          <option value="RESUELTO">Resuelto</option>
                          <option value="CERRADO">Cerrado</option>
                          <option value="PENDIENTE">Pendiente</option>
                        </select>
                      </label>
                      <div className={s.actions}>
                        {ticket.status !== "CERRADO" && (
                          <button
                            type="button"
                            className={`${common.btn} ${common.btnGhost}`}
                            disabled={isBusy}
                            onClick={() => void handleStatusChange(ticket.ticketId, "CERRADO")}
                          >
                            Cerrar ticket
                          </button>
                        )}
                        <button type="submit" className={`${common.btn} ${common.btnPrimary}`} disabled={isBusy}>
                          {isBusy ? "Guardando…" : "Enviar respuesta"}
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
