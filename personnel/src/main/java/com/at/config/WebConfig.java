package com.at.config;

import com.at.interceptor.AdminAuthInterceptor;
import com.at.interceptor.TokenInterceptor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class WebConfig implements WebMvcConfigurer {
    @jakarta.annotation.Resource
    private com.at.service.StaffSessions sessions;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        String[] publicEndpoints = {"/api/auth/login", "/api/auth/setup"};
        registry.addInterceptor(new TokenInterceptor()).addPathPatterns("/api/**")
                .excludePathPatterns(publicEndpoints).order(1);
        registry.addInterceptor(new com.at.interceptor.SessionGuard(sessions)).addPathPatterns("/api/**")
                .excludePathPatterns(publicEndpoints).order(2);
        registry.addInterceptor(new AdminAuthInterceptor()).addPathPatterns("/api/**").order(3);
    }
}
