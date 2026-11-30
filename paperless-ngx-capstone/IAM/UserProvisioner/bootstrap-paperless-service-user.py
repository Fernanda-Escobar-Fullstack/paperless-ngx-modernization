import time

from django.contrib.auth.models import Permission, User
from django.db import OperationalError, ProgrammingError


USERNAME = "service-account-codeforce-paperless-user-provisioner"
REQUIRED_PERMISSIONS = {"view_user", "add_user", "change_user"}
RETRY_ATTEMPTS = 60
RETRY_DELAY_SECONDS = 2

for attempt in range(RETRY_ATTEMPTS):
    try:
        permissions = list(
            Permission.objects.filter(
                content_type__app_label="auth",
                codename__in=REQUIRED_PERMISSIONS,
            ),
        )
        if {permission.codename for permission in permissions} != REQUIRED_PERMISSIONS:
            if attempt < RETRY_ATTEMPTS - 1:
                time.sleep(RETRY_DELAY_SECONDS)
                continue
            raise RuntimeError("Paperless user-management permissions are not available.")

        user, created = User.objects.get_or_create(
            username=USERNAME,
            defaults={"is_active": True, "is_staff": True, "is_superuser": True},
        )
        if not user.is_active:
            raise RuntimeError("The existing provisioner account is inactive; review it manually.")

        user.is_staff = True
        user.is_superuser = True
        if created:
            user.set_unusable_password()
            user.save(update_fields=["password", "is_staff", "is_superuser"])
        else:
            user.save(update_fields=["is_staff", "is_superuser"])
        user.user_permissions.add(*permissions)
        user.refresh_from_db()

        print({
            "username": user.username,
            "permissions_ready": all(
                user.has_perm(f"auth.{codename}")
                for codename in REQUIRED_PERMISSIONS
            ),
            "is_staff": user.is_staff,
            "is_superuser": user.is_superuser,
        })
        break
    except (OperationalError, ProgrammingError):
        if attempt == RETRY_ATTEMPTS - 1:
            raise
        time.sleep(RETRY_DELAY_SECONDS)
