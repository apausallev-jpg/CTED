BEGIN;

CREATE OR REPLACE FUNCTION attendance.lookup_active_card(p_uid text)
RETURNS TABLE(card_id integer, user_id integer, first_name text, last_name text, student_id text, role text)
LANGUAGE plpgsql STABLE STRICT AS $$
BEGIN
    RETURN QUERY
    SELECT c.card_id, u.user_id, u.first_name, u.last_name, u.student_id, u.role
    FROM attendance.rfid_cards c JOIN attendance.users u ON u.user_id = c.user_id
    WHERE c.card_uid = p_uid AND c.is_active AND u.is_active;
END;
$$;

CREATE OR REPLACE FUNCTION attendance.is_student_enrolled(p_user integer, p_section integer)
RETURNS boolean LANGUAGE plpgsql STABLE STRICT AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM attendance.enrollments e
        JOIN attendance.users u USING (user_id)
        WHERE e.user_id = p_user AND e.section_id = p_section
          AND u.role = 'student' AND u.is_active
    );
END;
$$;

CREATE OR REPLACE PROCEDURE attendance.activate_student_card(p_user integer, p_uid text)n?
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM attendance.users WHERE user_id = p_user AND role = 'student' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Student was not found' USING ERRCODE = 'P0002';
    END IF;
    CALL attendance.assign_card(p_user, p_uid);
    UPDATE attendance.users SET status = 'active', is_active = true, updated_at = now()
    WHERE user_id = p_user AND status = 'pending';
END;
$$;

CREATE OR REPLACE PROCEDURE attendance.deactivate_schedule(p_schedule integer)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE attendance.schedules SET is_active = false WHERE schedule_id = p_schedule;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Schedule was not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE attendance.class_sessions SET status = 'closed', closed_at = now()
    WHERE schedule_id = p_schedule AND status = 'open';
END;
$$;

CREATE OR REPLACE FUNCTION attendance.audit_row_change()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    row_before jsonb;
    row_after jsonb;
BEGIN
    IF TG_OP <> 'INSERT' THEN row_before := to_jsonb(OLD); END IF;
    IF TG_OP <> 'DELETE' THEN row_after := to_jsonb(NEW); END IF;
    INSERT INTO attendance.audit_logs (user_id, action, table_name, record_id, details)
    VALUES (
        nullif(current_setting('attendance.actor_id', true), '')::integer,
        TG_OP, TG_TABLE_NAME, (coalesce(row_after, row_before) ->> TG_ARGV[0])::integer,
        jsonb_build_object('before', row_before, 'after', row_after)
    );
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS audit_card_changes ON attendance.rfid_cards;
CREATE TRIGGER audit_card_changes AFTER INSERT OR UPDATE OR DELETE ON attendance.rfid_cards
FOR EACH ROW EXECUTE FUNCTION attendance.audit_row_change('card_id');

DROP TRIGGER IF EXISTS audit_reader_changes ON attendance.rfid_readers;
CREATE TRIGGER audit_reader_changes AFTER INSERT OR UPDATE OR DELETE ON attendance.rfid_readers
FOR EACH ROW EXECUTE FUNCTION attendance.audit_row_change('reader_id');

CREATE OR REPLACE VIEW attendance.active_readers AS
SELECT reader_id, reader_code, location, weekend_restricted
FROM attendance.rfid_readers WHERE is_active;

CREATE OR REPLACE VIEW attendance.active_student_roster AS
SELECT e.section_id, u.user_id, u.student_id, u.first_name, u.last_name
FROM attendance.enrollments e JOIN attendance.users u USING (user_id)
WHERE u.role = 'student' AND u.is_active;

CREATE OR REPLACE VIEW attendance.audit_activity AS
SELECT a.*, u.first_name || ' ' || u.last_name AS user_name, u.student_id
FROM attendance.audit_logs a LEFT JOIN attendance.users u USING (user_id);

COMMIT;
