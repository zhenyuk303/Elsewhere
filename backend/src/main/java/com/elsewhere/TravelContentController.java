package com.elsewhere;

import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
class TravelContentController {
    private final AuthService auth;
    private final TravelGuides guides;
    private final TravelCommunity community;
    private final TravelMedia media;
    private final FootprintUploads uploads;
    private final EditorialActivity editorial;
    private final EditorialCatalog catalog;

    TravelContentController(AuthService auth, TravelGuides guides, TravelCommunity community, TravelMedia media,
                            FootprintUploads uploads, EditorialActivity editorial, EditorialCatalog catalog) {
        this.auth = auth;
        this.guides = guides;
        this.community = community;
        this.media = media;
        this.uploads = uploads;
        this.editorial = editorial;
        this.catalog = catalog;
    }

    @GetMapping("/guides")
    List<TravelGuides.Guide> guides(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return guides.list(user(token).id());
    }

    @PutMapping("/guides/{id}")
    TravelGuides.Guide saveGuide(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                 @PathVariable String id, @Valid @RequestBody TravelGuides.Draft request) {
        return guides.save(user(token).id(), id, request);
    }

    @PostMapping("/travel-media/{id}")
    Map<String, String> finishMedia(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable UUID id) {
        return Map.of("src", uploads.completeMedia(user(token).id(), id.toString()));
    }

    @GetMapping("/travel-media/{id}")
    ResponseEntity<byte[]> media(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable UUID id) {
        return image(media.get(user(token).id(), id.toString()));
    }

    @GetMapping("/community/posts")
    TravelCommunity.Feed feed(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                              @RequestParam(defaultValue = "feed") String section,
                              @RequestParam(defaultValue = "") String q,
                              @RequestParam(required = false) String after,
                              @RequestParam(defaultValue = "24") int limit) {
        return community.feed(user(token).id(), section, q, after, limit);
    }

    @GetMapping("/community/posts/{id}")
    TravelCommunity.Post post(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable String id) {
        return community.post(user(token).id(), id);
    }

    @GetMapping("/community/drafts")
    List<TravelCommunity.Draft> drafts(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return community.drafts(user(token).id());
    }

    @PutMapping("/community/drafts/{id}")
    TravelCommunity.Draft saveDraft(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                    @PathVariable UUID id, @Valid @RequestBody TravelCommunity.Write request) {
        return community.saveDraft(user(token).id(), id.toString(), request);
    }

    @PutMapping("/community/posts/{id}")
    TravelCommunity.Post publish(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                 @PathVariable UUID id, @Valid @RequestBody TravelCommunity.Write request) {
        return community.publish(user(token), id.toString(), request);
    }

    @GetMapping("/community/posts/{id}/media/{asset}")
    ResponseEntity<byte[]> postMedia(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                     @PathVariable UUID id, @PathVariable UUID asset) {
        user(token);
        return image(community.image(id.toString(), asset.toString()));
    }

    @GetMapping("/community/posts/{id}/comments")
    List<TravelCommunity.Comment> comments(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                           @PathVariable String id, @RequestParam(defaultValue = "100") int limit,
                                           @RequestParam(required = false) UUID after) {
        return community.comments(user(token).id(), id, limit, after == null ? null : after.toString());
    }

    @PostMapping("/community/posts/{id}/comments")
    TravelCommunity.Comment comment(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                    @PathVariable String id, @Valid @RequestBody TravelCommunity.CommentWrite request) {
        return community.comment(user(token), id, request);
    }

    @PutMapping("/community/posts/{id}/like")
    ResponseEntity<Void> like(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable String id) {
        community.like(user(token).id(), id, true);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/community/posts/{id}/like")
    ResponseEntity<Void> unlike(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable String id) {
        community.like(user(token).id(), id, false);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/community/following")
    List<TravelCommunity.Contact> following(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return community.following(user(token).id());
    }

    @PutMapping("/community/following/{id}")
    ResponseEntity<Void> follow(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable String id) {
        community.follow(user(token).id(), id, true);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/community/following/{id}")
    ResponseEntity<Void> unfollow(@CookieValue(name = AuthController.COOKIE, required = false) String token, @PathVariable String id) {
        community.follow(user(token).id(), id, false);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/community/editorial/browser-import")
    ResponseEntity<Void> importEditorial(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                         @Valid @RequestBody EditorialActivity.Legacy data) {
        editorial.importBrowser(user(token).id(), data);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/community/editorial/messages")
    Map<String, List<EditorialActivity.Message>> editorialMessages(@CookieValue(name = AuthController.COOKIE, required = false) String token) {
        return editorial.messages(user(token).id());
    }

    @GetMapping("/community/editorial/authors/{id}/posts")
    List<TravelCommunity.Post> editorialAuthorPosts(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                                    @PathVariable String id) {
        return catalog.authorPosts(user(token).id(), id);
    }

    @PostMapping("/community/editorial/messages/{id}")
    EditorialActivity.Message saveEditorialMessage(@CookieValue(name = AuthController.COOKIE, required = false) String token,
                                                    @PathVariable String id, @Valid @RequestBody EditorialActivity.MessageWrite data) {
        return editorial.saveMessage(user(token).id(), id, data);
    }

    private AuthService.User user(String token) { return auth.requireUser(token); }
    private static ResponseEntity<byte[]> image(FootprintService.BinaryImage image) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("X-Content-Type-Options", "nosniff")
                .contentType(MediaType.parseMediaType(image.type())).body(image.data());
    }
}
