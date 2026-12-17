package com.descriptioncreator.backend.description;

import com.descriptioncreator.backend.usage.UsageService;
import org.springframework.http.HttpStatus;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@RestController
@EnableScheduling
@RequestMapping("/api/description-batches")
public class BatchDraftController {
    private final BatchDraftRepository drafts;
    private final ProductDescriptionService descriptions;
    private final UsageService usage;
    private final JsonMapper json = JsonMapper.builder().build();
    private static final Logger log =
        LoggerFactory.getLogger(BatchDraftController.class);

    BatchDraftController(BatchDraftRepository drafts, ProductDescriptionService descriptions, UsageService usage) {
        this.drafts = drafts;
        this.descriptions = descriptions;
        this.usage = usage;
    }

    @GetMapping
    public List<Item> list(Authentication user) {
        return drafts.findByOwnerOrderById(user.getName()).stream().map(this::item).toList();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void enqueue(Authentication user, @RequestBody List<Product> products) {
        if (products.isEmpty() || products.size() > 10 || products.stream().anyMatch(product ->
                product == null || product.id() == null || product.id().isBlank()
                        || product.handle() == null || product.handle().isBlank())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select 1 to 10 products");
        }
        for (Product product : products) {
            BatchDraft row = drafts.findByOwnerAndProductId(user.getName(), product.id()).orElseGet(BatchDraft::new);
            if (row.id != null && !"failed".equals(row.status)) continue;
            row.owner = user.getName();
            row.productId = product.id();
            row.handle = product.handle();
            row.productJson = json.writeValueAsString(product);
            row.status = "queued";
            row.error = null;
            drafts.save(row);
        }
    }

    @Scheduled(fixedDelay = 1000)
    @Transactional
    public void processNext() {
        var next = drafts.queuedIds(PageRequest.of(0, 1));
        if (next.isEmpty()) return;
        BatchDraft row = drafts.lockById(next.getFirst()).orElse(null);
        if (row == null || !"queued".equals(row.status)) return;
        ProductDescriptionDraftResponse draft;
        try {
            usage.assertGenerationAllowed(row.owner);
            draft = descriptions.generateDraft(row.handle);
            if (!row.productId.equals(draft.productId())) {
                throw new IllegalStateException("Product identity changed");
            }
        } catch (RuntimeException failure) {
            log.error("Batch generation failed: id={}, handle={}",
        row.id, row.handle, failure);
            row.status = "failed";
            row.error = failure instanceof ResponseStatusException response && response.getStatusCode().value() == 429
                    ? "Monthly generation limit reached." : "Generation failed.";
            return;
        }
        row.draftJson = json.writeValueAsString(draft);
        row.description = draft.generatedDescription();
        row.status = "ready";
        usage.recordGeneration(row.owner, draft.productId(), draft.handle());
    }

    @PutMapping("/{id}")
    @Transactional
    public Item save(Authentication user, @PathVariable Long id, @RequestBody Edit edit) {
        BatchDraft row = readyDraft(user, id);
        if (edit.description() == null || edit.description().length() > 20000) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid description");
        }
        if (!java.util.Objects.equals(row.description, edit.description())) row.approved = false;
        row.description = edit.description();
        return item(row);
    }

    @PostMapping("/{id}/approve")
    @Transactional
    public Item approve(Authentication user, @PathVariable Long id, @RequestBody Edit edit) {
        BatchDraft row = readyDraft(user, id);
        requireMatchingDescription(row, edit);
        if (row.description.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Description is required");
        }
        row.approved = true;
        return item(row);
    }

    @PostMapping("/{id}/publish-approved")
    @Transactional
    public PublishDescriptionResponse publishApproved(Authentication user, @PathVariable Long id,
            @RequestBody Edit approved) {
        BatchDraft row = readyDraft(user, id);
        if (!Boolean.TRUE.equals(row.approved)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Draft approval has changed");
        }
        return publish(row, approved);
    }

    @PostMapping("/{id}/publish")
    @Transactional
    public PublishDescriptionResponse publish(Authentication user, @PathVariable Long id, @RequestBody Edit approved) {
        return publish(readyDraft(user, id), approved);
    }

    private void requireMatchingDescription(BatchDraft row, Edit approved) {
        if (!java.util.Objects.equals(row.description, approved.description())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The saved draft has changed");
        }
    }

    private PublishDescriptionResponse publish(BatchDraft row, Edit approved) {
        requireMatchingDescription(row, approved);
        var draft = readDraft(row);
        var response = descriptions.publishDescription(draft.handle(), draft.productId(),
                new PublishDescriptionRequest(row.description, draft.existingDescriptionHtml()));
        drafts.delete(row);
        return response;
    }

    @PostMapping("/{id}/regenerate")
    @Transactional
    public ProductDescriptionDraftResponse regenerate(Authentication user, @PathVariable Long id) {
        BatchDraft row = readyDraft(user, id);
        usage.assertGenerationAllowed(row.owner);
        var draft = descriptions.generateDraft(row.handle);
        if (!row.productId.equals(draft.productId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Product identity changed");
        }
        row.draftJson = json.writeValueAsString(draft);
        row.description = draft.generatedDescription();
        row.approved = false;
        usage.recordGeneration(row.owner, draft.productId(), draft.handle());
        return draft;
    }

    private BatchDraft readyDraft(Authentication user, Long id) {
        return drafts.lockById(id).filter(row -> row.owner.equals(user.getName()) && "ready".equals(row.status))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    private ProductDescriptionDraftResponse readDraft(BatchDraft row) {
        return row.draftJson == null ? null : json.readValue(row.draftJson, ProductDescriptionDraftResponse.class);
    }

    private Item item(BatchDraft row) {
        return new Item(row.id, json.readValue(row.productJson, Product.class),
                row.status, readDraft(row), row.description, row.error, Boolean.TRUE.equals(row.approved));
    }

    public record Product(String id, String title, String handle, String descriptionHtml, String createdAt, String updatedAt) {}
    public record Edit(String description) {}
    public record Item(Long id, Product product, String status, ProductDescriptionDraftResponse draft,
                       String description, String error, boolean approved) {}
}
