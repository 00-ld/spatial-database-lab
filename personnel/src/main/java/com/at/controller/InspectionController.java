package com.at.controller;

import com.at.annotation.RequiresRole;
import com.at.pojo.Result;
import com.at.service.Inspections;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/inspections")
public record InspectionController(Inspections inspections) {
    @GetMapping
    public Result<List<Inspections.Summary>> list(@RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String filter) {
        return Result.success(inspections.list(page, filter));
    }

    @GetMapping("/stops")
    public Result<List<Inspections.Stop>> stops(@RequestParam String id) {
        return Result.success(inspections.stops(id));
    }

    @PostMapping
    public Result<String> create(@RequestBody Inspections.Plan plan, @RequestAttribute String username) {
        return Result.success(inspections.create(plan, username));
    }

    @PostMapping("/check")
    public Result<Void> check(@RequestBody Inspections.Report report, @RequestAttribute String username) {
        inspections.check(report, username);
        return Result.success();
    }

    @RequiresRole("admin")
    @PostMapping("/resolve")
    public Result<Void> resolve(@RequestBody Inspections.Report report, @RequestAttribute String username) {
        inspections.resolve(report, username);
        return Result.success();
    }
}
