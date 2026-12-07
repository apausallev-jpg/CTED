-- Run after Schema.sql. Demo rows and audit entries are rolled back.
BEGIN;
SET LOCAL search_path = attendance, public;

DO $$
DECLARE
    demo_key text := 'schema-test-' || txid_current();
    student integer;
    teacher integer;
    subject integer;
    section integer;
    reader integer;
    schedule integer;
    class_session integer;
    attendance_log integer;
BEGIN
    INSERT INTO users (student_id, first_name, last_name, password_hash, role)
    VALUES (demo_key, 'Demo', 'Student', 'test-only', 'student') RETURNING user_id INTO student;
    INSERT INTO users (student_id, first_name, last_name, password_hash, role)
    VALUES (demo_key || '-teacher', 'Demo', 'Faculty', 'test-only', 'faculty') RETURNING user_id INTO teacher;
    INSERT INTO subjects (subject_code, subject_name) VALUES (demo_key, 'Demo Subject')
    RETURNING subject_id INTO subject;
    INSERT INTO sections (section_name) VALUES (demo_key) RETURNING section_id INTO section;
    INSERT INTO rfid_readers (reader_code, location) VALUES (demo_key, 'Demo Room')
    RETURNING reader_id INTO reader;
    INSERT INTO enrollments (section_id, user_id) VALUES (section, student);
    INSERT INTO schedules (subject_id, section_id, faculty_id, reader_id, day_of_week, start_time, end_time)
    VALUES (subject, section, teacher, reader, 'Monday', '08:00', '09:00') RETURNING schedule_id INTO schedule;
    INSERT INTO class_sessions (schedule_id, session_date) VALUES (schedule, current_date)
    RETURNING session_id INTO class_session;

    CALL assign_card(student, demo_key);
    CALL assign_card(teacher, demo_key || '-teacher');
    BEGIN
        CALL assign_card(teacher, demo_key);
        RAISE EXCEPTION 'Expected an assigned card conflict';
    EXCEPTION WHEN unique_violation THEN
        IF NOT EXISTS (SELECT 1 FROM rfid_cards WHERE user_id = teacher AND is_active) THEN
            RAISE EXCEPTION 'Failed assignment deactivated the original card';
        END IF;
    END;

    INSERT INTO attendance_logs (session_id, user_id, status, recorded_by)
    VALUES (class_session, student, attendance_status('08:00', '08:16', 15), 'manual')
    RETURNING log_id INTO attendance_log;

    IF attendance_status('08:00', '08:15', 15) <> 'present'
       OR student_attendance_rate(student) <> 100
       OR session_attendance_count(class_session) <> 1
       OR NOT EXISTS (SELECT 1 FROM session_summary WHERE session_id = class_session AND late_count = 1)
       OR NOT EXISTS (SELECT 1 FROM attendance_report WHERE log_id = attendance_log AND status = 'late') THEN
        RAISE EXCEPTION 'Attendance calculation or report did not match expected values';
    END IF;

    CALL remove_session_student(class_session, student, 'Test removal');
    CALL close_session(class_session);
    IF session_attendance_count(class_session) <> 0
       OR NOT EXISTS (SELECT 1 FROM session_boots WHERE session_id = class_session AND user_id = student)
       OR NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = student AND type = 'absent')
       OR NOT EXISTS (SELECT 1 FROM audit_logs WHERE table_name = 'attendance_logs' AND record_id = attendance_log AND action = 'DELETE')
       OR NOT EXISTS (SELECT 1 FROM audit_logs WHERE table_name = 'class_sessions' AND record_id = class_session AND action = 'UPDATE')
       OR NOT EXISTS (SELECT 1 FROM audit_logs WHERE table_name = 'schedules' AND record_id = schedule AND action = 'INSERT')
       OR NOT EXISTS (SELECT 1 FROM class_sessions WHERE session_id = class_session AND status = 'closed') THEN
        RAISE EXCEPTION 'Procedure or audit result did not match expected values';
    END IF;
END;
$$;

ROLLBACK;
