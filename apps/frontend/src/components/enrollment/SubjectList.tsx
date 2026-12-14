import { useState } from "react";
import { Icon } from "../Icon";
import { teachersLabel } from "../../hooks/useCourseEnrollment";
import type { AvailableSubject, Commission, StudentEnrollment } from "../../types";
import styles from "./SubjectList.module.css";

interface AvailableSubjectsListProps {
  subjects: AvailableSubject[];
  enrollments: StudentEnrollment[];
  disabled?: boolean;
  onSelectCommission: (subject: AvailableSubject, commission: Commission) => void;
}

function subjectMeta(subject: AvailableSubject): string {
  const parts = [subject.subjectCode];
  if (subject.year) parts.push(`${subject.year}° Año`);
  if (subject.semester) parts.push(`${subject.semester}° Cuatrimestre`);
  return parts.join(" • ");
}

function unavailableReasons(subject: AvailableSubject): string[] {
  const reasons: string[] = [];
  if (subject.inProgressPeriod) {
    const { semester, year } = subject.inProgressPeriod;
    reasons.push(`La estás cursando (${semester}° cuat. ${year})`);
  }
  if (subject.missingRequirements.length > 0) {
    const reqs = subject.missingRequirements
      .map((m) => `${m.subjectName} (${m.requiredCondition === "APROBADA" ? "aprobada" : "regularizada"})`)
      .join(", ");
    reasons.push(`Correlativas pendientes: ${reqs}`);
  }
  if (subject.commissions.length === 0) {
    reasons.push("Sin comisiones abiertas en este período");
  } else if (subject.commissions.every((c) => c.enrolledCount >= c.capacity)) {
    reasons.push("Sin cupo disponible en las comisiones");
  }
  return reasons;
}

export default function AvailableSubjectsList({
  subjects,
  enrollments,
  disabled = false,
  onSelectCommission,
}: AvailableSubjectsListProps) {
  const [showUnavailable, setShowUnavailable] = useState(false);

  const enrollmentBySubject = new Map(enrollments.map((e) => [e.studyPlanSubjectId, e]));

  const availableSubjects: AvailableSubject[] = [];
  const unavailableSubjects: AvailableSubject[] = [];

  for (const subject of subjects) {
    const isEnrolled = enrollmentBySubject.has(subject.studyPlanSubjectId);
    const hasOpenSeat = subject.commissions.some((c) => c.enrolledCount < c.capacity);
    const isAvailable =
      isEnrolled ||
      (subject.commissions.length > 0 &&
        subject.missingRequirements.length === 0 &&
        !subject.inProgressPeriod &&
        hasOpenSeat);

    if (isAvailable) availableSubjects.push(subject);
    else unavailableSubjects.push(subject);
  }

  return (
    <>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Materias Disponibles para Cursar</h2>

        {availableSubjects.length === 0 ? (
          <p className={styles.emptyMessage}>
            No tenés materias disponibles para cursar en este período.
          </p>
        ) : (
          <div className={styles.grid}>
            {availableSubjects.map((subject) => {
              const enrollment = enrollmentBySubject.get(subject.studyPlanSubjectId);

              return (
                <div key={subject.studyPlanSubjectId} className={styles.card}>
                  <div className={styles.cardHeader}>
                    <h3>{subject.subjectName}</h3>
                    <p className={styles.cardMeta}>{subjectMeta(subject)}</p>
                  </div>

                  <div className={styles.commissionsList}>
                    {subject.commissions.map((comm) => {
                      const isThisCommission = enrollment?.courseOfferingId === comm.courseOfferingId;
                      const isFull = comm.enrolledCount >= comm.capacity;

                      let label = "Inscribirse";
                      if (isThisCommission) label = "Inscripto";
                      else if (enrollment) label = `Inscripto en ${enrollment.commission}`;
                      else if (isFull) label = "Sin cupo";

                      return (
                        <div key={comm.courseOfferingId} className={styles.commissionItem}>
                          <div className={styles.commissionInfo}>
                            <strong>Comisión {comm.name}</strong>
                            <span>{comm.scheduleText}</span>
                            <span>Docente: {teachersLabel(comm.teachers)}</span>
                            <span className={isFull ? styles.quotaBadgeFull : styles.quotaBadge}>
                              Cupo: {comm.enrolledCount} / {comm.capacity}
                              {isFull && " (sin vacantes)"}
                            </span>
                          </div>
                          <button
                            type="button"
                            className={styles.enrollBtn}
                            disabled={disabled || Boolean(enrollment) || isFull}
                            onClick={() => onSelectCommission(subject, comm)}
                          >
                            {label}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {unavailableSubjects.length > 0 && (
        <section className={styles.section}>
          <div className={styles.unavailableBox}>
            <button
              type="button"
              className={styles.unavailableTrigger}
              aria-expanded={showUnavailable}
              onClick={() => setShowUnavailable((prev) => !prev)}
            >
              <span className={styles.unavailableTitle}>Materias no disponibles</span>
              <span className={styles.unavailableMeta}>
                <span className={styles.unavailableCount}>{unavailableSubjects.length} materias</span>
                <Icon
                  name="chevronRight"
                  size={18}
                  className={`${styles.chevron} ${showUnavailable ? styles.chevronOpen : ""}`}
                />
              </span>
            </button>

            {showUnavailable && (
              <div className={styles.unavailableBody}>
                <div className={styles.grid}>
                  {unavailableSubjects.map((subject) => {
                    const reasons = unavailableReasons(subject);
                    return (
                      <div key={subject.studyPlanSubjectId} className={`${styles.card} ${styles.cardUnavailable}`}>
                        <div className={styles.cardHeader}>
                          <h3>{subject.subjectName}</h3>
                          <p className={styles.cardMeta}>{subjectMeta(subject)}</p>
                          {reasons.map((reason) => (
                            <p key={reason} className={styles.requirementsWarning}>
                              {reason}
                            </p>
                          ))}
                        </div>

                        {subject.commissions.length > 0 && (
                          <div className={styles.commissionsList}>
                            {subject.commissions.map((comm) => {
                              const isFull = comm.enrolledCount >= comm.capacity;
                              return (
                                <div key={comm.courseOfferingId} className={styles.commissionItem}>
                                  <div className={styles.commissionInfo}>
                                    <strong>Comisión {comm.name}</strong>
                                    <span>{comm.scheduleText}</span>
                                    <span>Docente: {teachersLabel(comm.teachers)}</span>
                                    <span className={isFull ? styles.quotaBadgeFull : styles.quotaBadge}>
                                      Cupo: {comm.enrolledCount} / {comm.capacity}
                                      {isFull && " (sin vacantes)"}
                                    </span>
                                  </div>
                                  <button type="button" className={styles.enrollBtn} disabled>
                                    No disponible
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
