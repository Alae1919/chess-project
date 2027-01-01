package com.chess.api.controller;

import com.chess.api.dto.AuthDto;
import com.chess.application.AuthService;
import com.chess.security.IntrusionFilter;
import com.chess.security.IntrusionGuard;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth")
@Tag(name = "Auth", description = "Register, login, token refresh")
public class AuthController {

    private final AuthService authService;
    private final IntrusionGuard intrusionGuard;

    public AuthController(AuthService authService, IntrusionGuard intrusionGuard) {
        this.authService = authService;
        this.intrusionGuard = intrusionGuard;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Register a new user account")
    public AuthDto.AuthTokens register(@Valid @RequestBody AuthDto.RegisterRequest req) {
        return authService.register(req);
    }

    @PostMapping("/login")
    @Operation(summary = "Login and receive JWT tokens")
    public AuthDto.AuthTokens login(@Valid @RequestBody AuthDto.LoginRequest req, HttpServletRequest request) {
        try {
            return authService.login(req);
        } catch (IllegalArgumentException wrongPassword) {
            IntrusionFilter.failedLogin(intrusionGuard, request, req.email());
            throw wrongPassword;
        }
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "End a session: its refresh token stops working")
    public void logout(@Valid @RequestBody AuthDto.LogoutRequest req) {
        authService.logout(req.refreshToken());
    }

    @PostMapping("/refresh")
    @Operation(summary = "Exchange a refresh token for new tokens")
    public AuthDto.AuthTokens refresh(@Valid @RequestBody AuthDto.RefreshRequest req) {
        return authService.refresh(req.refreshToken());
    }
}
