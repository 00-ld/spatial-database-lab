package com.at.service;

import com.at.exception.ApiException;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class Inspections {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Map<String, Site> sites;

    private record Site(double x, double y) {}
    public record Visit(String device, String vehicle, int road, boolean completed) {}
    public record Plan(String id, String title, Map<String, List<Integer>> roads, List<Visit> visits) {}
    public record Report(String id, String device, String action, String note) {}
    public record Summary(String id, String title, String roads, String creator, LocalDateTime created,
                          int total, int pending, int issues) {}
    public record Stop(String device, String vehicle, int road, double x, double y, String state,
                       String finding, String checkedBy, LocalDateTime checkedAt,
                       String resolution, String resolvedBy, LocalDateTime resolvedAt) {}

    public Inspections(JdbcTemplate jdbc, ObjectMapper mapper) throws IOException {
        this.jdbc = jdbc;
        this.mapper = mapper;
        // Match sql/15_patrol_distance.sql. Keep coordinates in each order even if the catalog changes.
        Map<String, Site> catalog = new HashMap<>();
        try (var stream = new ClassPathResource("catalog/devices.geojson").getInputStream()) {
            for (JsonNode feature : mapper.readTree(stream).required("features")) {
                JsonNode point = feature.required("geometry").required("coordinates");
                double x = point.required(0).asDouble() - 457447.93;
                double y = 3854994.90 - point.required(1).asDouble();
                if (x >= 0 && x <= 1000 && y >= 0 && y <= 540) {
                    catalog.put(feature.required("properties").required("SensorID").asText(), new Site(x, y));
                }
            }
        }
        sites = Map.copyOf(catalog);
    }

    private static void validateId(String id) {
        if (id == null || id.length() != 36 || !UUID.fromString(id).toString().equals(id)) {
            throw new IllegalArgumentException("无效工单号");
        }
    }

    private String validatePlan(Plan plan) {
        validateId(plan.id());
        if (plan.title() == null || plan.title().isBlank() || plan.title().length() > 60
                || plan.visits() == null || plan.visits().isEmpty() || plan.visits().size() > sites.size()
                || plan.roads() == null || plan.roads().size() > 4) {
            throw new IllegalArgumentException("请核对工单名称和设备数量");
        }
        plan.roads().forEach((vehicle, roads) -> {
            if (!vehicle.matches("0[1-4]") || roads == null || roads.size() > 46
                    || roads.stream().anyMatch(r -> r == null || r < 1 || r > 46)) {
                throw new IllegalArgumentException("车辆或道路无效");
            }
        });
        Set<String> devices = new HashSet<>();
        for (Visit visit : plan.visits()) {
            if (visit == null || visit.device() == null || !sites.containsKey(visit.device())
                    || !devices.add(visit.device()) || visit.vehicle() == null
                    || !plan.roads().getOrDefault(visit.vehicle(), List.of()).contains(visit.road())) {
                throw new IllegalArgumentException("设备重复、未知或未分配到对应路线");
            }
        }
        try {
            return mapper.writeValueAsString(plan.roads());
        } catch (JsonProcessingException ex) {
            throw new IllegalArgumentException("无法保存道路清单", ex);
        }
    }

    @Transactional
    public String create(Plan plan, String username) {
        String roads = validatePlan(plan);
        // The client retains the same identifier on retry. A duplicate rolls back before any stops are written.
        try {
            jdbc.update("INSERT INTO inspection_order(id,title,roads,created_by) VALUES(?,?,?,?)",
                    plan.id(), plan.title().strip(), roads, username);
        } catch (org.springframework.dao.DuplicateKeyException ex) {
            throw new ApiException(409, 409, "工单已存在，请回工作台核对");
        }
        jdbc.batchUpdate("""
                INSERT INTO inspection_stop
                 (order_id,seq,device,vehicle,road,x,y,state,finding,checked_by,checked_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,IF(?,CURRENT_TIMESTAMP,NULL))
                """, java.util.stream.IntStream.range(0, plan.visits().size()).mapToObj(index -> {
            Visit visit = plan.visits().get(index);
            Site site = sites.get(visit.device());
            return new Object[]{plan.id(), index, visit.device(), visit.vehicle(), visit.road(), site.x(), site.y(),
                    visit.completed() ? "done" : "pending", visit.completed() ? "调度进度导入" : null,
                    visit.completed() ? username : null, visit.completed()};
        }).toList());
        return plan.id();
    }

    public List<Summary> list(int page, String filter) {
        if (page < 1 || page > 100000 || !List.of("", "active", "issue", "closed").contains(filter)) {
            throw new IllegalArgumentException("工单筛选条件或页码无效");
        }
        return jdbc.query("""
                SELECT o.id,o.title,o.roads,o.created_by,o.created_at,s.total,s.pending,s.issues
                FROM inspection_order o JOIN (
                    SELECT order_id, COUNT(*) total, SUM(state='pending') pending, SUM(state='issue') issues
                    FROM inspection_stop GROUP BY order_id
                ) s ON s.order_id=o.id
                WHERE ?='' OR (?='active' AND pending+issues>0)
                   OR (?='issue' AND issues>0) OR (?='closed' AND pending+issues=0)
                ORDER BY o.created_at DESC,o.id DESC LIMIT 7 OFFSET ?
                """, (rs, row) -> new Summary(rs.getString(1), rs.getString(2), rs.getString(3),
                rs.getString(4), rs.getObject(5, LocalDateTime.class), rs.getInt(6), rs.getInt(7), rs.getInt(8)),
                filter, filter, filter, filter, (page - 1) * 6);
    }

    // One bounded snapshot per map. The UI paginates the matching checklist locally.
    public List<Stop> stops(String id) {
        validateId(id);
        return jdbc.query("""
                SELECT device,vehicle,road,x,y,state,finding,checked_by,checked_at,resolution,resolved_by,resolved_at
                FROM inspection_stop WHERE order_id=? ORDER BY seq LIMIT 1072
                """, (rs, row) -> new Stop(rs.getString(1), rs.getString(2), rs.getInt(3), rs.getDouble(4),
                rs.getDouble(5), rs.getString(6), rs.getString(7), rs.getString(8),
                rs.getObject(9, LocalDateTime.class), rs.getString(10), rs.getString(11),
                rs.getObject(12, LocalDateTime.class)), id);
    }

    private static String validateReport(Report report) {
        validateId(report.id());
        if (report.device() == null || report.device().isBlank() || report.device().length() > 80
                || report.note() == null || report.note().length() > 240) {
            throw new IllegalArgumentException("设备或处置记录无效");
        }
        return report.note().strip();
    }

    public void check(Report report, String username) {
        String note = validateReport(report);
        boolean isIssue = "issue".equals(report.action());
        if (isIssue ? note.isEmpty() : !"done".equals(report.action()) || !note.isEmpty()) {
            throw new IllegalArgumentException("请明确检查结果，异常必须填写原因");
        }
        requireChange(jdbc.update("""
                UPDATE inspection_stop SET state=?,finding=?,checked_by=?,checked_at=CURRENT_TIMESTAMP
                WHERE order_id=? AND device=? AND state='pending'
                """, report.action(), note, username, report.id(), report.device()));
    }

    public void resolve(Report report, String username) {
        String note = validateReport(report);
        if (!"resolve".equals(report.action()) || note.isEmpty()) throw new IllegalArgumentException("请填写复核结果");
        requireChange(jdbc.update("""
                UPDATE inspection_stop SET state='resolved',resolution=?,resolved_by=?,resolved_at=CURRENT_TIMESTAMP
                WHERE order_id=? AND device=? AND state='issue'
                """, note, username, report.id(), report.device()));
    }

    private static void requireChange(int count) {
        if (count != 1) throw new ApiException(409, 409, "设备状态已变化，请刷新工单后核对");
    }
}
