package com.at.service;

import com.at.exception.ApiException;
import com.at.mapper.UserMapper;
import com.at.pojo.User;
import com.at.pojo.dto.AuthRequestDTO;
import jakarta.annotation.PostConstruct;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.util.Objects;

@Service
public class StaffSessions {
    private final JdbcTemplate jdbc;
    private final UserMapper users;
    private final PasswordEncoder encoder;

    public StaffSessions(JdbcTemplate jdbc, UserMapper users, PasswordEncoder encoder) {
        this.jdbc = jdbc;
        this.users = users;
        this.encoder = encoder;
    }

    @PostConstruct
    void migrate() {
        new ResourceDatabasePopulator(new ClassPathResource("staff-session.sql"))
                .execute(Objects.requireNonNull(jdbc.getDataSource()));
    }

    public record Account(String username, String role) {}

    public java.util.List<Account> accounts(int page) {
        if (page < 1 || page > 100000) throw new IllegalArgumentException("无效页码");
        return jdbc.query("SELECT username, role FROM `user` ORDER BY id DESC LIMIT 11 OFFSET ?",
                (rs, n) -> new Account(rs.getString(1), rs.getString(2)), (page - 1) * 10);
    }

    public boolean needsSetup() {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT NOT EXISTS (SELECT 1 FROM `user`)
                   AND NOT EXISTS (SELECT 1 FROM staff_bootstrap)
                """, Boolean.class));
    }

    @Transactional
    public void setup(AuthRequestDTO input) {
        if (!needsSetup()) throw new ApiException(409, 409, "管理员已初始化");
        validateAccount(input);
        try {
            // The single primary key serializes competing first-run requests.
            jdbc.update("INSERT INTO staff_bootstrap (id) VALUES (1)");
            User user = new User();
            user.setUsername(input.getUsername().trim());
            user.setPassword(encoder.encode(input.getPassword()));
            user.setRole("admin");
            if (users.insert(user) != 1) throw new IllegalStateException("管理员创建失败");
        } catch (DuplicateKeyException e) {
            throw new ApiException(409, 409, "管理员已初始化");
        }
    }

    public static void validateAccount(AuthRequestDTO input) {
        if (!input.getUsername().trim().matches("[a-zA-Z0-9_.-]{5,40}"))
            throw new IllegalArgumentException("账号需为 5 至 40 位字母、数字、点、下划线或短横线");
        if (input.getPassword().isBlank() || input.getPassword().length() < 10
                || input.getPassword().length() > 128)
            throw new IllegalArgumentException("密码长度应为 10 至 128 位");
    }

    public void verify(Object userId, Object role, Object username, String sessionId) {
        if (sessionId == null || !Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM `user` u WHERE u.id=? AND u.role=? AND u.username=?
                  AND NOT EXISTS (SELECT 1 FROM staff_revoked WHERE session_id=?))
                """, Boolean.class, userId, role, username, sessionId))) {
            throw new ApiException(401, 401, "登录已失效，请重新登录");
        }
    }

    @Transactional
    public void logout(String sessionId, long expiryMillis) {
        jdbc.update("DELETE FROM staff_revoked WHERE expires_at < CURRENT_TIMESTAMP LIMIT 500");
        jdbc.update("""
                INSERT INTO staff_revoked (session_id, expires_at) VALUES (?, ?)
                ON DUPLICATE KEY UPDATE session_id=session_id
                """, sessionId, new Timestamp(expiryMillis));
    }
}
