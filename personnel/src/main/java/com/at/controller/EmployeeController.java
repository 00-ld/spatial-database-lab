package com.at.controller;

import com.at.annotation.RequiresRole;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import com.at.pojo.Employee;
import com.at.pojo.Result;
import com.at.pojo.dto.EmployeeResponseDTO;
import com.at.pojo.dto.EmployeeSaveDTO;
import com.at.service.EmployeeService;
import jakarta.annotation.Resource;
import jakarta.validation.Valid;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 普通账号只能查询脱敏分页结果。完整列表和档案写入需要管理员权限。
 */
@Slf4j
@RestController
@RequestMapping("/api/employee")
public class EmployeeController {

    @Resource
    private EmployeeService employeeService;

    @Resource
    private com.at.service.EmployeeDirectory directory;

    @GetMapping("/departments")
    public Result<List<com.at.service.EmployeeDirectory.Department>> departments(
            @RequestParam(defaultValue = "1") int page) {
        return Result.success(directory.departments(page));
    }

    @GetMapping("/page")
    public Result<com.at.service.EmployeeDirectory.Page> page(
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String status,
            @RequestParam(defaultValue = "") String department,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "10") int size,
            @RequestAttribute("role") String role) {
        return Result.success(directory.find(keyword, status, department, page, size, "admin".equals(role)));
    }

    @RequiresRole("admin")
    @GetMapping("/list")
    public Result<List<EmployeeResponseDTO>> list() {
        List<Employee> list = employeeService.listEmployees();
        return Result.success(list.stream().map(EmployeeResponseDTO::fromEntity).toList());
    }

    @PostMapping
    @RequiresRole("admin")
    public Result<EmployeeResponseDTO> create(@Valid @RequestBody EmployeeSaveDTO dto) {
        Employee employee = employeeService.createEmployee(dto);
        return Result.success(EmployeeResponseDTO.fromEntity(employee));
    }

    @PutMapping("/{id}")
    @RequiresRole("admin")
    public Result<EmployeeResponseDTO> update(@PathVariable Long id, @Valid @RequestBody EmployeeSaveDTO dto) {
        Employee employee = employeeService.updateEmployee(id, dto);
        return Result.success(EmployeeResponseDTO.fromEntity(employee));
    }

    @DeleteMapping("/{id}")
    @RequiresRole("admin")
    public Result<?> delete(@PathVariable Long id) {
        boolean deleted = employeeService.deleteEmployee(id);
        if (!deleted) {
            return Result.error(400, "员工不存在");
        }
        return Result.success("员工已删除");
    }
}
