package com.at.controller;

import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Fixed course snapshots. Both routes use the same login and session guards as the portal. */
@RestController
@RequestMapping("/api/samples")
public class SamplesController {
    @GetMapping("/flow")
    public ResponseEntity<Resource> flow() {
        return sample("catalog/flow.json");
    }

    @GetMapping("/devices")
    public ResponseEntity<Resource> devices() {
        return sample("catalog/devices.geojson");
    }

    private static ResponseEntity<Resource> sample(String path) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .contentType(MediaType.APPLICATION_JSON).body(new ClassPathResource(path));
    }
}
