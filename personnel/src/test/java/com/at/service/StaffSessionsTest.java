package com.at.service;

import com.at.exception.ApiException;
import com.at.mapper.UserMapper;
import com.at.pojo.dto.AuthRequestDTO;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class StaffSessionsTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final StaffSessions sessions = new StaffSessions(jdbc, mock(UserMapper.class), mock(PasswordEncoder.class));

    @Test
    void invalidOrRevokedSessionsAreRejected() {
        assertThrows(ApiException.class, () -> sessions.verify(1, "admin", "sample", null));
        assertThrows(ApiException.class, () -> sessions.verify(1, "admin", "sample", "revoked"));
    }

    @Test
    void weakInputAndOversizedPagesFailBeforeDatabaseAccess() {
        AuthRequestDTO input = new AuthRequestDTO();
        input.setUsername("invalid name");
        input.setPassword(java.util.UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class, () -> StaffSessions.validateAccount(input));
        input.setUsername("sample");
        assertDoesNotThrow(() -> StaffSessions.validateAccount(input));
        input.setPassword("x".repeat(9));
        assertThrows(IllegalArgumentException.class, () -> StaffSessions.validateAccount(input));
        EmployeeDirectory directory = new EmployeeDirectory(jdbc);
        assertThrows(IllegalArgumentException.class, () -> directory.find("", "", 0, 10, true));
        assertThrows(IllegalArgumentException.class, () -> directory.find("", "", 1, 101, true));
        assertThrows(IllegalArgumentException.class, () -> directory.find("", "other", 1, 10, true));
        verifyNoInteractions(jdbc);
    }

    @Test
    void existingAccountsCannotBeReinitialized() {
        ApiException failure = assertThrows(ApiException.class, () -> sessions.setup(new AuthRequestDTO()));
        assertEquals(409, failure.getHttpStatus());
    }
}
