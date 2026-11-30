FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY ACL/OCR/OcrAcl.Api.csproj ACL/OCR/
RUN dotnet restore ACL/OCR/OcrAcl.Api.csproj
COPY ACL/OCR/ ACL/OCR/
RUN dotnet publish ACL/OCR/OcrAcl.Api.csproj -c Release --no-restore -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
COPY --from=build /app/publish .
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "OcrAcl.Api.dll"]
