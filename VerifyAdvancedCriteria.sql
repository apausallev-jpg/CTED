-- Run after AdvancedCriteria.sql. Verification rows are rolled back.
BEGIN;

DO $$
DECLARE
    owner_id integer;
    pending_id integer;
    card_prefix text := 'VERIFY-' || txid_current();
BEGIN
    IF (SELECT count(*) FROM pg_proc
        WHERE pronamespace = 'attendance'::regnamespace AND prokind = 'f'
          AND prorettype <> 'trigger'::regtype) < 5
       OR (SELECT count(*) FROM pg_proc
           WHERE pronamespace = 'attendance'::regnamespace AND prokind = 'p') < 5
       OR (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
           WHERE c.relnamespace = 'attendance'::regnamespace AND NOT t.tgisinternal) < 5
       OR (SELECT count(*) FROM pg_views WHERE schemaname = 'attendance') < 5 THEN
        RAISE EXCEPTION 'The advanced database object counts are below target';
    END IF;

    INSERT INTO attendance.users (student_id, first_name, last_name, password_hash, role, status, is_active)
    VALUES (card_prefix || '-OWNER', 'Verification', 'Owner', 'unused', 'student', 'active', true)
    RETURNING user_id INTO owner_id;
    INSERT INTO attendance.users (student_id, first_name, last_name, password_hash, role)
    VALUES (card_prefix || '-PENDING', 'Verification', 'Pending', 'unused', 'student')
    RETURNING user_id INTO pending_id;

    PERFORM set_config('attendance.actor_id', owner_id::text, true);
    CALL attendance.assign_card(owner_id, card_prefix || '-BUSY');
    CALL attendance.assign_card(pending_id, card_prefix || '-OLD');

    BEGIN
        CALL attendance.activate_student_card(pending_id, card_prefix || '-BUSY');
        RAISE EXCEPTION 'Expected a duplicate-card error';
    EXCEPTION WHEN unique_violation THEN
        IF NOT EXISTS (SELECT 1 FROM attendance.rfid_cards
                       WHERE card_uid = card_prefix || '-OLD' AND is_active)
           OR NOT EXISTS (SELECT 1 FROM attendance.users WHERE user_id = pending_id AND status = 'pending') THEN
            RAISE EXCEPTION 'Failed assignment changed the card or account';
        END IF;
    END;

    CALL attendance.activate_student_card(pending_id, card_prefix || '-NEW');
    IF NOT EXISTS (SELECT 1 FROM attendance.lookup_active_card(card_prefix || '-NEW') c WHERE c.user_id = pending_id)
       OR NOT EXISTS (SELECT 1 FROM attendance.audit_activity
                      WHERE user_id = owner_id AND table_name = 'rfid_cards' AND action = 'INSERT'
                        AND details->'after'->>'card_uid' = card_prefix || '-NEW')
       OR attendance.attendance_status('08:00', '08:16', 15) <> 'late' THEN
        RAISE EXCEPTION 'Expected active card, attributed trigger audit, and late calculation';
    END IF;
END;
$$;

ROLLBACK;
