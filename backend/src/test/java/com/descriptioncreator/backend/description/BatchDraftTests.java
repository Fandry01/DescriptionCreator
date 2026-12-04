package com.descriptioncreator.backend.description;

import com.descriptioncreator.backend.usage.UsageService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import java.util.List;
import java.util.Collections;

import static org.assertj.core.api.Assertions.*;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:batch_drafts",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.jpa.hibernate.ddl-auto=create-drop"
})
@Transactional
class BatchDraftTests {
    @Autowired BatchDraftRepository repository;

    @Test
    void persistedBatchCanBeReviewedEditedAndPublishedByItsOwner() {
        var descriptions = new TestDescriptions();
        var usage = new TestUsage();
        var api = new BatchDraftController(repository, descriptions, usage);
        var owner = new UsernamePasswordAuthenticationToken("owner@example.com", null);
        var other = new UsernamePasswordAuthenticationToken("other@example.com", null);
        var product = new BatchDraftController.Product("product-1", "Bag", "bag", null, "", "");

        assertThatThrownBy(() -> api.enqueue(owner, Collections.nCopies(11, product)))
                .isInstanceOf(ResponseStatusException.class);
        api.enqueue(owner, List.of(product));
        assertThat(descriptions.generations).isZero();

        var reopened = new BatchDraftController(repository, descriptions, usage);
        reopened.processNext();
        var ready = reopened.list(owner).getFirst();
        assertThat(ready.draft()).isEqualTo(descriptions.draft);
        assertThat(reopened.list(other)).isEmpty();
        var edit = new BatchDraftController.Edit("Approved edit");
        assertThatThrownBy(() -> reopened.save(other, ready.id(), edit))
                .isInstanceOf(ResponseStatusException.class);
        reopened.save(owner, ready.id(), edit);
        assertThat(api.list(owner).getFirst().description()).isEqualTo("Approved edit");
        assertThat(usage.generations).isEqualTo(1);
        assertThat(descriptions.generations).isEqualTo(1);
        assertThat(descriptions.published).isNull();

        assertThat(reopened.approve(owner, ready.id(), edit).approved()).isTrue();
        assertThat(reopened.save(owner, ready.id(), edit).approved()).isTrue();
        var changed = new BatchDraftController.Edit("Updated after approval");
        assertThat(reopened.save(owner, ready.id(), changed).approved()).isFalse();
        assertThatThrownBy(() -> reopened.publishApproved(owner, ready.id(), changed))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(descriptions.published).isNull();
        reopened.save(owner, ready.id(), edit);
        reopened.approve(owner, ready.id(), edit);
        reopened.publishApproved(owner, ready.id(), edit);
        assertThat(descriptions.published).isEqualTo(new PublishDescriptionRequest("Approved edit", null));
        assertThat(api.list(owner)).isEmpty();

        api.enqueue(owner, List.of(product));
        reopened.processNext();
        var unreviewed = reopened.list(owner).getFirst();
        assertThat(unreviewed.approved()).isFalse();
        reopened.publish(owner, unreviewed.id(), new BatchDraftController.Edit("Draft"));
        assertThat(descriptions.published).isEqualTo(new PublishDescriptionRequest("Draft", null));
    }

    private static class TestDescriptions extends ProductDescriptionService {
        final ProductDescriptionDraftResponse draft =
                new ProductDescriptionDraftResponse("product-1", "Bag", "bag", null, "Draft", null);
        int generations;
        PublishDescriptionRequest published;

        TestDescriptions() { super(null, null, null, null); }

        @Override public ProductDescriptionDraftResponse generateDraft(String handle) {
            generations++;
            return draft;
        }

        @Override PublishDescriptionResponse publishDescription(String handle, String productId,
                PublishDescriptionRequest request) {
            assertThat(handle).isEqualTo("bag");
            assertThat(productId).isEqualTo("product-1");
            published = request;
            return new PublishDescriptionResponse(productId, handle, "<p>Approved edit</p>");
        }
    }

    private static class TestUsage extends UsageService {
        int generations;

        TestUsage() { super(null, null, 100); }

        @Override public void assertGenerationAllowed(String email) {}

        @Override public void recordGeneration(String email, String productId, String handle) {
            assertThat(email).isEqualTo("owner@example.com");
            generations++;
        }
    }
}
