package com.at.controller;

import com.at.exception.ApiException;
import com.at.pojo.Result;
import com.at.pojo.dto.AuthRequestDTO;
import com.at.service.StaffSessions;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.Set;

@RestController
@RequestMapping("/api/auth")
public class StaffSessionController {
    private final StaffSessions sessions;

    public StaffSessionController(StaffSessions sessions) {
        this.sessions = sessions;
    }

    @GetMapping("/setup")
    public Result<Boolean> status() {
        return Result.success(sessions.needsSetup());
    }

    @PostMapping("/setup")
    public Result<Void> setup(@Valid @RequestBody AuthRequestDTO input, HttpServletRequest request) {
        if (!Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1").contains(request.getRemoteAddr())
                || !"setup".equals(request.getHeader("X-Park-Action"))
                || "cross-site".equals(request.getHeader("Sec-Fetch-Site"))) {
            throw new ApiException(403, 403, "请在本机初始化");
        }
        sessions.setup(input);
        return Result.success();
    }

    @com.at.annotation.RequiresRole("admin")
    @GetMapping("/accounts")
    public Result<java.util.List<StaffSessions.Account>> accounts(@RequestParam(defaultValue = "1") int page) {
        return Result.success(sessions.accounts(page));
    }

    @GetMapping("/me")
    public Result<Map<String, Object>> me(HttpServletRequest request) {
        return Result.success(Map.of("username", request.getAttribute("username"),
                "role", request.getAttribute("role")));
    }

    @PostMapping("/logout")
    public Result<Void> logout(HttpServletRequest request) {
        sessions.logout((String) request.getAttribute("sessionId"),
                (Long) request.getAttribute("sessionExpiry"));
        return Result.success();
    }
}
