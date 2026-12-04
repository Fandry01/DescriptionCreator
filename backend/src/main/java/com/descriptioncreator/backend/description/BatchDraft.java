package com.descriptioncreator.backend.description;

import jakarta.persistence.*;

@Entity
@Table(uniqueConstraints = @UniqueConstraint(columnNames = {"owner", "product_id"}))
class BatchDraft {
    @Id @GeneratedValue
    Long id;
    @Column(nullable = false)
    String owner;
    @Column(name = "product_id", nullable = false)
    String productId;
    String handle;
    @Column(columnDefinition = "text")
    String productJson;
    @Column(columnDefinition = "text")
    String draftJson;
    @Column(columnDefinition = "text")
    String description;
    Boolean approved;
    String status;
    String error;
}
