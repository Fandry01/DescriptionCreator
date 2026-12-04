package com.descriptioncreator.backend.description;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.domain.Pageable;
import java.util.List;
import java.util.Optional;

interface BatchDraftRepository extends JpaRepository<BatchDraft, Long> {
    List<BatchDraft> findByOwnerOrderById(String owner);
    Optional<BatchDraft> findByOwnerAndProductId(String owner, String productId);
    @Query("select d.id from BatchDraft d where d.status = 'queued' order by d.id")
    List<Long> queuedIds(Pageable page);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from BatchDraft d where d.id = :id")
    Optional<BatchDraft> lockById(Long id);
}
