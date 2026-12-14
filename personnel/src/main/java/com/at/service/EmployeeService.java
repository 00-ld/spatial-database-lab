package com.at.service;

import com.at.mapper.EmployeeMapper;
import com.at.pojo.Employee;
import com.at.pojo.dto.EmployeeSaveDTO;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Objects;

@Slf4j
@Service
public class EmployeeService {

    @Resource
    private EmployeeMapper employeeMapper;

    public List<Employee> listEmployees() {
        List<Employee> list = employeeMapper.selectList();
        return list;
    }

    public Employee createEmployee(EmployeeSaveDTO dto) {
        ensureEmployeeNoAvailable(dto.getEmployeeNo(), null);
        Employee employee = toEntity(new Employee(), dto);
        int rows = employeeMapper.insert(employee);
        if (rows <= 0) {
            throw new IllegalStateException("员工保存失败");
        }
        return employee;
    }

    public Employee updateEmployee(Long id, EmployeeSaveDTO dto) {
        ensureEmployeeNoAvailable(dto.getEmployeeNo(), id);
        Employee employee = toEntity(new Employee(), dto);
        employee.setId(id);
        int rows = employeeMapper.update(employee);
        if (rows == 0) {
            throw new IllegalArgumentException("Employee does not exist: " + id);
        }
        return employee;
    }

    public boolean deleteEmployee(Long id) {
        int rows = employeeMapper.deleteById(id);
        return rows > 0;
    }

    private Employee toEntity(Employee employee, EmployeeSaveDTO dto) {
        employee.setName(dto.getName());
        employee.setAge(dto.getAge());
        employee.setGender(dto.getGender());
        employee.setPhone(dto.getPhone());
        employee.setDepartment(dto.getDepartment());
        employee.setEmployeeNo(dto.getEmployeeNo());
        employee.setStatus(dto.getStatus());
        employee.setJobDesc(dto.getJobDesc());
        return employee;
    }

    private void ensureEmployeeNoAvailable(Integer employeeNo, Long currentEmployeeId) {
        Employee existing = employeeMapper.selectByEmployeeNo(employeeNo);
        if (existing != null && !Objects.equals(existing.getId(), currentEmployeeId)) {
            throw new IllegalArgumentException("Employee number already exists: " + employeeNo);
        }
    }
}
