package com.at.interceptor;

import com.at.service.StaffSessions;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.servlet.HandlerInterceptor;

public record SessionGuard(StaffSessions sessions) implements HandlerInterceptor {
    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!"OPTIONS".equalsIgnoreCase(request.getMethod())) {
            sessions.verify(request.getAttribute("userId"), request.getAttribute("role"),
                    request.getAttribute("username"), (String) request.getAttribute("sessionId"));
        }
        return true;
    }
}
