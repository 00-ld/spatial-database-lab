package com.at.service;

import com.at.pojo.dto.EmployeeResponseDTO;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class EmployeeDirectory {
    private final JdbcTemplate jdbc;

    public EmployeeDirectory(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Totals(long total, long present, long onLeave, long departed) {}
    public record Page(Totals counts, List<EmployeeResponseDTO> rows) {}

    private static final String FILTER = """
            FROM employee
            WHERE (? = '' OR status = ?)
              AND (? = '' OR LOCATE(?, name) > 0 OR LOCATE(?, department) > 0
                   OR CAST(employee_no AS CHAR) = ?)
            """;

    @Transactional(readOnly = true)
    public Page find(String keyword, String status, int page, int size, boolean isAdmin) {
        if (keyword.length() > 50 || page < 1 || page > 100000 || size < 1 || size > 100
                || !List.of("", "在岗", "休假", "离职").contains(status)) {
            throw new IllegalArgumentException("无效的筛选或分页条件");
        }
        String q = keyword.trim();
        Totals counts = jdbc.queryForObject("""
                SELECT COUNT(*), COUNT(CASE WHEN status='在岗' THEN 1 END),
                       COUNT(CASE WHEN status='休假' THEN 1 END),
                       COUNT(CASE WHEN status='离职' THEN 1 END)
                """ + FILTER, (rs, n) -> new Totals(rs.getLong(1), rs.getLong(2),
                rs.getLong(3), rs.getLong(4)), status, status, q, q, q, q);
        List<EmployeeResponseDTO> rows = jdbc.query("""
                SELECT id, name, age, gender, phone, department, employee_no, status, job_desc
                """ + FILTER + " ORDER BY id DESC LIMIT ? OFFSET ?", (rs, n) ->
                new EmployeeResponseDTO(rs.getLong("id"), rs.getString("name"),
                        isAdmin ? rs.getObject("age", Integer.class) : null,
                        isAdmin ? rs.getObject("gender", Integer.class) : null,
                        isAdmin ? rs.getString("phone") : null, rs.getString("department"),
                        rs.getObject("employee_no", Integer.class), rs.getString("status"),
                        rs.getString("job_desc"), null),
                status, status, q, q, q, q, size, (page - 1) * size);
        return new Page(counts, rows);
    }
}
