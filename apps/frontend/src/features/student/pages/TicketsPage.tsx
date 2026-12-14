import { useEffect, useState, type FormEvent } from "react";
import {
  TICKET_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  ticketsApi,
  type SupportTicket,
  type TicketCategory,
  type TicketStatus,
} from "../../../api/tickets.api";
import { Icon } from "../../../components/Icon";
import common from "../common.module.css";
import s from "./TicketsPage.module.css";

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

export function TicketsPage() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<TicketCategory>("INSCRIPCIONES");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [openTicketId, setOpenTicketId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const list = await ticketsApi.listMyTickets();
      setTickets(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar tus tickets.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    ticketsApi
      .listMyTickets()
      .then((list) => {
        if (!cancelled) {
          setTickets(list);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "No se pudieron cargar tus tickets.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const created = await ticketsApi.createTicket({ subject, category, description });
      setTickets((prev) => [created, ...prev]);
      setOpenTicketId(created.ticketId);
      setSubject("");
      setDescription("");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudo crear el ticket.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReply(ticketId: number, e: FormEvent) {
    e.preventDefault();
    if (!replyText.trim()) return;
    setReplying(true);
    try {
      const updated = await ticketsApi.replyAsStudent(ticketId, replyText);
      setTickets((prev) => prev.map((t) => (t.ticketId === ticketId ? updated : t)));
      setReplyText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar la respuesta.");
    } finally {
      setReplying(false);
    }
  }

  return (
    <div className={common.page}>
      <header className={common.pageHeader}>
        <div>
          <h1 className={common.title}>Mesa de tickets</h1>
          <p className={common.subtitle}>Elevá consultas o reclamos a la administración y seguí su resolución</p>
        </div>
      </header>

      <section className={`${common.card} ${common.cardPad}`}>
        <h2 className={common.cardTitle}>Nuevo ticket</h2>
        <form className={s.form} onSubmit={(e) => void handleCreate(e)}>
          <div className={s.formRow}>
            <label className={s.fieldGroup}>
              <span className={s.label}>Asunto</span>
              <input
                className={common.field}
                type="text"
                required
                minLength={4}
                maxLength={200}
                placeholder="Ej: Consulta por correlatividad de Análisis II"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label className={s.fieldGroup}>
              <span className={s.label}>Categoría</span>
              <select
                className={common.field}
                value={category}
                onChange={(e) => setCategory(e.target.value as TicketCategory)}
              >
                {(Object.keys(TICKET_CATEGORY_LABELS) as TicketCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {TICKET_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className={s.fieldGroup}>
            <span className={s.label}>Detalle</span>
            <textarea
              className={`${common.field} ${s.textarea}`}
              required
              minLength={10}
              maxLength={2000}
              placeholder="Describí tu consulta o inconveniente con el mayor detalle posible..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          {formError && <p className={s.error} role="alert">{formError}</p>}

          <div className={s.actions}>
            <button type="submit" className={`${common.btn} ${common.btnPrimary}`} disabled={submitting}>
              {submitting ? "Enviando…" : "Elevar ticket"}
            </button>
          </div>
        </form>
      </section>

      <section className={s.ticketList} aria-label="Mis tickets">
        <h2 className={common.cardTitle}>Mis tickets ({tickets.length})</h2>
        {loading && <div className={`${common.card} ${common.empty}`}>Cargando tickets…</div>}
        {error && (
          <div className={`${common.card} ${common.empty}`} role="alert">
            <p>{error}</p>
            <button type="button" className={`${common.btn} ${common.btnPrimary}`} onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        )}
        {!loading && !error && tickets.length === 0 && (
          <div className={`${common.card} ${common.empty}`}>Todavía no elevaste ningún ticket.</div>
        )}

        {tickets.map((ticket) => {
          const isOpen = openTicketId === ticket.ticketId;
          return (
            <article key={ticket.ticketId} className={`${common.card} ${s.ticketCard}`}>
              <button
                type="button"
                className={s.ticketSummary}
                aria-expanded={isOpen}
                onClick={() => {
                  setOpenTicketId(isOpen ? null : ticket.ticketId);
                  setReplyText("");
                }}
              >
                <div className={s.ticketMain}>
                  <strong>
                    #{ticket.ticketId} · {ticket.subject}
                  </strong>
                  <div className={s.ticketMeta}>
                    <span>{TICKET_CATEGORY_LABELS[ticket.category]}</span>
                    <span>·</span>
                    <span>Actualizado {formatDateTime(ticket.updatedAt)}</span>
                    <span>·</span>
                    <span>{ticket.messages.length} respuestas</span>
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
                              {msg.authorName} ({msg.authorRole === "ADMINISTRADOR" ? "Administración" : "Vos"})
                            </strong>
                            <span>{formatDateTime(msg.createdAt)}</span>
                          </div>
                          <p className={s.messageBody}>{msg.body}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {ticket.status !== "CERRADO" && (
                    <form className={s.replyForm} onSubmit={(e) => void handleReply(ticket.ticketId, e)}>
                      <textarea
                        className={`${common.field} ${s.textarea}`}
                        placeholder="Agregar un comentario o respuesta..."
                        minLength={2}
                        maxLength={2000}
                        required
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                      />
                      <div className={s.actions}>
                        <button type="submit" className={`${common.btn} ${common.btnPrimary}`} disabled={replying}>
                          {replying ? "Enviando…" : "Responder"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
