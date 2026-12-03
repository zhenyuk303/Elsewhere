package com.elsewhere;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/profile")
class AccountProfileController {
    record Avatar(String avatarUrl) {}
    record Username(String username) {}

    private final AuthService auth;
    private final AccountProfile profile;

    AccountProfileController(AuthService auth, AccountProfile profile) {
        this.auth = auth;
        this.profile = profile;
    }

    @GetMapping
    AccountProfile.Profile get(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return profile.get(auth.requireUser(token));
    }

    @PutMapping("/username")
    AuthService.User renameUsername(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                    @RequestBody Username request) {
        return auth.renameUsername(auth.requireUser(token), request.username());
    }

    @GetMapping("/avatar")
    ResponseEntity<byte[]> avatar(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff").contentType(MediaType.IMAGE_JPEG)
                .body(profile.avatar(auth.requireUser(token).id()));
    }

    @PutMapping(path = "/avatar", consumes = MediaType.IMAGE_JPEG_VALUE)
    Avatar replaceAvatar(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                         HttpServletRequest request) throws IOException {
        long owner = auth.requireUser(token).id();
        if (request.getContentLengthLong() > AccountProfile.MAX_AVATAR_BYTES) throw AccountProfile.avatarTooLarge();
        byte[] jpeg = request.getInputStream().readNBytes(AccountProfile.MAX_AVATAR_BYTES + 1);
        return new Avatar(profile.replaceAvatar(owner, jpeg));
    }
}
