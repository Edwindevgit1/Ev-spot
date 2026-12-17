"""
Booking and walk-in proposals and approvals, under /conversations. Behind the driver guards. The limits are per driver:
proposals (of either kind, one budget) about 20 a minute, approvals about 10 a minute.
"""

from typing import Any

from src.shared.middlewares.pipeline import Route, Router

from ..controllers.action_controller import ActionController
from ..validations.action_validations import ApproveActionRequest, CreateProposalRequest, CreateWalkInProposalRequest, RejectActionRequest


def create_action_router(proposals: Any, approvals: Any, propose_limit: Any, approve_limit: Any, walk_in_proposals: Any = None, walk_in_approvals: Any = None) -> Router:
    c = ActionController(proposals, approvals, walk_in_proposals, walk_in_approvals)
    routes = [Route("POST", "/{id}/booking-proposals", c.propose, CreateProposalRequest, propose_limit)]
    if walk_in_proposals:
        routes.append(Route("POST", "/{id}/walk-in-proposals", c.propose_walk_in, CreateWalkInProposalRequest, propose_limit))
    routes += [
        Route("POST", "/{id}/actions/{actionId}/approve", c.approve, ApproveActionRequest, approve_limit),
        Route("POST", "/{id}/actions/{actionId}/reject", c.reject, RejectActionRequest),
    ]
    # Walk-ins have their own routes and service: the booking routes never reach a walk-in action, nor these a booking.
    if walk_in_approvals:
        routes += [
            Route("POST", "/{id}/walk-in-actions/{actionId}/approve", c.approve_walk_in, ApproveActionRequest, approve_limit),
            Route("POST", "/{id}/walk-in-actions/{actionId}/reject", c.reject_walk_in, RejectActionRequest),
        ]
    return routes
